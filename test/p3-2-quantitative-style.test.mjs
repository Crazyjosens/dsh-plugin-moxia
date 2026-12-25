import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { LibraryError } from '../core.js'
import { createProject, saveCharacter } from '../project-store.js'
import { acceptChapterDraft, saveChapterDraft, saveChapterPlan } from '../project-outline.js'
import {
  QUANTITATIVE_SCENE_MIN_CHARS,
  QUANTITATIVE_STYLE_MIN_CHARS,
  STYLE_PROFILE_REL,
  generateQuantitativeStyle,
  generateStyleProfile,
  getStyleProfile,
} from '../style-core.js'
import { assembleWritingContext } from '../recommend-core.js'

// ---------------------------------------------------------------------------
// Helpers (synthetic prose written only for these tests)

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'moxia-quant-style-test-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function makeProject(dir, options = {}) {
  const project = await createProject(dir, {
    name: options.name || '量化文风测试',
    title: options.title || '量化文风测试',
    genre: options.genre === undefined ? '古言' : options.genre,
  })
  await saveChapterPlan(dir, project.id, { title: '雨夜', planned_words: 3000, goal: '测试章节目标' })
  return project
}

async function acceptText(dir, projectId, chapter, content) {
  await saveChapterDraft(dir, projectId, { chapter, content })
  const accepted = await acceptChapterDraft(dir, projectId, { chapter, content, confirmed: true })
  return accepted.version
}

// Dialogue-heavy synthetic chapter: mostly quoted speech with short tags.
function dialogueChapter(tag, loops = 140) {
  const lines = []
  for (let index = 0; index < loops; index += 1) {
    lines.push(`“第${index + 1}次，${tag}，你把这页看完。”她说。`)
    lines.push(`“第${index + 1}行，我抄好了，你再核对。”他把纸翻过来。`)
  }
  return lines.join('\n')
}

// Action-heavy synthetic chapter: no dialogue, short sentences, more adjectives.
function actionChapter(tag, loops = 140) {
  const lines = []
  for (let index = 0; index < loops; index += 1) {
    lines.push(`第${index + 1}步，${tag}。他握紧冰冷的刀，踏过沉重的石板，听见安静的风声。`)
    lines.push(`对手退了一步。他跟着上前。`)
  }
  return lines.join('\n')
}

const OVERRIDE_KEYS = [
  'sentenceLength.mean', 'sentenceLength.cv', 'sentenceLength.buckets.short', 'sentenceLength.buckets.long',
  'dialogueRatio', 'adjectiveDensityPer1000', 'paragraphLengthVariance.std', 'leDensityPer1000',
  'synonymCycleRate', 'subjectOmissionRate',
]

test('P3-2: quantitative layer refuses author samples under 6000 chars and writes nothing', async () => {
  await withTempDir(async dir => {
    assert.equal(QUANTITATIVE_STYLE_MIN_CHARS, 6000)
    const project = await makeProject(dir)
    await acceptText(dir, project.id, 'ch_001', '雨停了。他收起伞，往巷口走。')
    await assert.rejects(
      () => generateQuantitativeStyle(dir, project.id),
      error => error instanceof LibraryError && error.code === 'style-sample-too-small' && /6000/.test(error.message) && /未写入/.test(error.message),
    )
    assert.equal(await getStyleProfile(dir, project.id), null)
  })
})

test('P3-2: quantitative layer refuses mixed genres and non-author samples', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir, { genre: '古言' })
    await acceptText(dir, project.id, 'ch_001', dialogueChapter('甲'))
    await assert.rejects(
      () => generateQuantitativeStyle(dir, project.id, { chapterGenres: { ch_001: '现言' } }),
      error => error instanceof LibraryError && error.code === 'style-genres-mixed' && /古言/.test(error.message) && /现言/.test(error.message),
    )
    assert.equal(await getStyleProfile(dir, project.id), null)

    const mixed = await makeProject(dir, { name: '混题材项目', genre: '古言/现言' })
    await acceptText(dir, mixed.id, 'ch_001', dialogueChapter('乙'))
    await assert.rejects(
      () => generateQuantitativeStyle(dir, mixed.id),
      error => error instanceof LibraryError && error.code === 'style-genres-mixed',
    )
    assert.equal(await getStyleProfile(dir, mixed.id), null)

    await assert.rejects(
      () => generateQuantitativeStyle(dir, project.id, { includeAccepted: false, samples: [{ title: '机器稿', origin: 'author', text: dialogueChapter('丙') }] }),
      error => error instanceof LibraryError && error.code === 'quantitative-author-samples-only',
    )
    await assert.rejects(
      () => generateQuantitativeStyle(dir, project.id, { samples: [{ title: '机器稿', origin: 'author', text: dialogueChapter('丁') }] }),
      error => error instanceof LibraryError && error.code === 'quantitative-author-samples-only',
    )
    assert.equal(await getStyleProfile(dir, project.id), null)
  })
})

test('P3-2: author-triggered quantitative layer computes all seven metrics, persists safely and preserves objective/subjective layers', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await saveCharacter(dir, project.id, { name: '林晚', fields: { '语言习惯': '短句，先问再做' } })
    await acceptText(dir, project.id, 'ch_001', dialogueChapter('甲'))
    await saveChapterPlan(dir, project.id, { id: 'ch_002', title: '第二章', goal: '打斗' })
    await acceptText(dir, project.id, 'ch_002', actionChapter('乙'))

    const firstProfile = await generateStyleProfile(dir, project.id)
    const objectiveBefore = structuredClone(firstProfile.profile.objective)
    const subjectiveBefore = structuredClone(firstProfile.profile.subjective)
    const result = await generateQuantitativeStyle(dir, project.id, { chapterScenes: { ch_001: '对话', ch_002: '打斗' } })
    assert.equal(result.reused, false)
    const profile = result.profile
    assert.equal(profile.revision, firstProfile.profile.revision + 1)
    assert.deepEqual(profile.objective, objectiveBefore, 'objective layer is untouched')
    assert.deepEqual(profile.subjective, subjectiveBefore, 'subjective layer is untouched')

    const q = profile.quantitative
    assert.equal(q.formatVersion, 1)
    assert.equal(q.method, 'local-deterministic-quant-v1')
    assert.equal(q.minChars, 6000)
    assert.equal(q.sampleCount, 2)
    assert.ok(q.totalChars >= 6000)
    assert.deepEqual([...q.chapterIds].sort(), ['ch_001', 'ch_002'])
    assert.match(q.sourceFingerprint, /^[0-9a-f]{64}$/)
    const metrics = q.metrics
    for (const key of ['sentenceLength', 'dialogueRatio', 'adjectiveDensityPer1000', 'paragraphLengthVariance', 'leDensityPer1000', 'synonymCycleRate', 'subjectOmissionRate']) {
      assert.ok(key in metrics, `metrics.${key}`)
    }
    assert.ok(metrics.sentenceLength.count > 0)
    assert.ok(metrics.sentenceLength.mean > 0 && metrics.sentenceLength.median > 0)
    assert.ok(metrics.sentenceLength.cv >= 0)
    const bucketSum = metrics.sentenceLength.buckets.short + metrics.sentenceLength.buckets.medium + metrics.sentenceLength.buckets.long
    assert.ok(Math.abs(bucketSum - 1) < 0.01, 'sentence buckets cover the whole text')
    assert.ok(metrics.dialogueRatio > 0 && metrics.dialogueRatio < 1)
    assert.ok(metrics.adjectiveDensityPer1000 > 0)
    assert.ok(metrics.paragraphLengthVariance.variance > 0)
    assert.ok(metrics.paragraphLengthVariance.std > 0)
    assert.ok(metrics.leDensityPer1000 > 0)
    assert.ok(metrics.synonymCycleRate >= 0 && metrics.synonymCycleRate <= 1)
    assert.ok(metrics.subjectOmissionRate >= 0 && metrics.subjectOmissionRate <= 1)
    assert.ok(metrics.methodNotes.adjectiveDensityPer1000.includes('启发式'))
    assert.ok(metrics.methodNotes.synonymCycleRate.includes('启发式'))
    assert.ok(metrics.methodNotes.subjectOmissionRate.includes('启发式'))

    // Optional scene cards only store differing overrides.
    assert.ok(q.scenes.dialogue && q.scenes.fight)
    assert.equal(q.scenes.dialogue.scene, '对话')
    assert.equal(q.scenes.fight.scene, '打斗')
    assert.ok(q.scenes.dialogue.chars >= QUANTITATIVE_SCENE_MIN_CHARS)
    const dialogueOverride = q.scenes.dialogue.override
    const fightOverride = q.scenes.fight.override
    assert.ok(dialogueOverride.dialogueRatio, 'dialogue scene records the differing dialogue ratio')
    assert.ok(dialogueOverride.dialogueRatio.value > dialogueOverride.dialogueRatio.baseline)
    assert.ok(fightOverride.dialogueRatio.value < fightOverride.dialogueRatio.baseline)
    for (const card of Object.values(q.scenes)) {
      assert.ok(Object.keys(card.override).length > 0)
      for (const [key, diff] of Object.entries(card.override)) {
        assert.ok(OVERRIDE_KEYS.includes(key), `override key ${key}`)
        assert.ok(Math.abs(diff.value - diff.baseline) >= 0.15 * Math.max(Math.abs(diff.baseline), 0.01) - 0.001, `${key} is only stored when differing`)
        assert.ok(Math.abs(diff.delta - (diff.value - diff.baseline)) < 0.001)
      }
    }
    assert.ok(q.warnings.length >= 0)
    assert.ok(q.notes.some(note => note.includes('作者已验收章节')))
    assert.ok(q.disclaimer.includes('不调用模型'))

    // Persisted in the profile file without copying raw chapter text.
    const profilePath = join(dir, project.directory, ...STYLE_PROFILE_REL.split('/'))
    const raw = await readFile(profilePath, 'utf8')
    assert.equal(raw.includes('第1次，甲，你把这页看完'), false)
    assert.equal(raw.includes('他握紧冰冷的刀'), false)
    assert.deepEqual((await getStyleProfile(dir, project.id)).quantitative, q)

    // Recompute happens only on explicit author call and bumps the revision.
    const again = await generateQuantitativeStyle(dir, project.id)
    assert.equal(again.reused, false)
    assert.equal(again.profile.revision, profile.revision + 1)
    assert.equal(again.profile.id, profile.id)
    assert.equal(again.profile.createdAt, profile.createdAt)
  })
})

test('P3-2: machine-generated text is rejected without overwriting the stored card; unaccepted drafts are never sampled', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir, { genre: '现言' })
    await acceptText(dir, project.id, 'ch_001', dialogueChapter('丙'))
    const created = await generateQuantitativeStyle(dir, project.id)
    const before = structuredClone(created.profile.quantitative)
    await assert.rejects(
      () => generateQuantitativeStyle(dir, project.id, { samples: [{ title: '模型生成章', origin: 'author', text: dialogueChapter('机器') }] }),
      error => error instanceof LibraryError && error.code === 'quantitative-author-samples-only',
    )
    assert.deepEqual((await getStyleProfile(dir, project.id)).quantitative, before)

    const second = await makeProject(dir, { name: '草稿不计入', genre: '现言' })
    await acceptText(dir, second.id, 'ch_001', dialogueChapter('丁'))
    await saveChapterPlan(dir, second.id, { id: 'ch_002', title: '第二章', goal: '草稿' })
    await saveChapterDraft(dir, second.id, { chapter: 'ch_002', content: actionChapter('戊') })
    const onlyAccepted = await generateQuantitativeStyle(dir, second.id)
    assert.deepEqual(onlyAccepted.quantitative.chapterIds, ['ch_001'])
    assert.equal(onlyAccepted.quantitative.sampleCount, 1)
    assert.equal(onlyAccepted.quantitative.scenes.dialogue, undefined, 'no scene labels means no scene cards')
  })
})

test('P3-2: base quantitative layer enters the stable prefix and scene overrides enter the dynamic tier only', async () => {
  await withTempDir(async dir => {
    const project = await makeProject(dir)
    await acceptText(dir, project.id, 'ch_001', dialogueChapter('甲'))
    await saveChapterPlan(dir, project.id, { id: 'ch_002', title: '第二章', goal: '打斗' })
    await acceptText(dir, project.id, 'ch_002', actionChapter('乙'))
    await generateQuantitativeStyle(dir, project.id, { chapterScenes: { ch_001: '对话', ch_002: '打斗' } })

    const dialogueCtx = await assembleWritingContext(dir, project.id, { chapter: 'ch_001', maxChars: 30000, writeLog: false, scene: '对话' })
    const fightCtx = await assembleWritingContext(dir, project.id, { chapter: 'ch_001', maxChars: 30000, writeLog: false, scene: '打斗' })
    const plainCtx = await assembleWritingContext(dir, project.id, { chapter: 'ch_001', maxChars: 30000, writeLog: false })

    assert.match(dialogueCtx.text, /量化风格层（作者已验收样本/)
    assert.match(dialogueCtx.text, /句长均值/)
    assert.match(dialogueCtx.text, /场景风格差异（对话/)
    assert.match(dialogueCtx.text, /dialogueRatio/)
    assert.equal(dialogueCtx.text.includes('场景风格差异（打斗'), false)
    assert.match(fightCtx.text, /场景风格差异（打斗/)
    assert.equal(fightCtx.text.includes('场景风格差异（对话'), false)
    assert.equal(plainCtx.text.includes('场景风格差异'), false)
    assert.equal(dialogueCtx.cache.prefixHash, fightCtx.cache.prefixHash, 'scene override stays out of the stable prefix')
    assert.equal(dialogueCtx.cache.prefixHash, plainCtx.cache.prefixHash)
  })
})
