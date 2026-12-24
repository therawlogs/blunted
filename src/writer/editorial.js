// Pure editorial working-copy data. All offsets are UTF-16 textarea offsets.
// Stored material is never pruned or repaired by silently discarding fields.
export function edClone(value) { return JSON.parse(JSON.stringify(value)); }

export function edEmpty() {
  return { version: 1, nextStep: '', notes: [], cuts: [], keeps: [], preserves: [], checkpoints: [], alternative: null };
}

function edObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be an object.');
}
function edString(value, label) {
  if (typeof value !== 'string') throw new Error(label + ' must be text.');
}
function edRecord(value, label, ids) {
  edObject(value, label);
  if (typeof value.id !== 'string' || !value.id || ids.has(value.id)) throw new Error(label + ' has a missing or duplicate ID.');
  ids.add(value.id);
  edString(value.createdAt, label + ' creation time');
  edString(value.updatedAt, label + ' update time');
}
function edValidateAnchor(anchor) {
  edObject(anchor, 'Passage anchor');
  if (!Number.isInteger(anchor.from) || !Number.isInteger(anchor.to) || anchor.from < 0 || anchor.to <= anchor.from ||
      typeof anchor.exactText !== 'string' || anchor.exactText.length !== anchor.to - anchor.from ||
      typeof anchor.detached !== 'boolean') throw new Error('Invalid passage anchor.');
  edString(anchor.before, 'Anchor context'); edString(anchor.after, 'Anchor context');
}
function edSafeJSON(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new Error('Working copy contains unsupported data.');
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Working copy contains an unsafe property.');
    edSafeJSON(value[key], seen);
  }
  seen.delete(value);
}
const SECRET_KEY_RE = /^(api[_-]?key|token|access[_-]?token|refresh[_-]?token|secret|client[_-]?secret|password|authorization|cookie|private[_-]?key|api[_-]?secret|access[_-]?token[_-]?secret)$/i;
const TARGET_ID_RE = /^(general|[a-z0-9-]+:[a-z0-9-]+)$/;
const VALID_ID_RE = /^[a-zA-Z0-9-]{1,100}$/;

export function edHasSecretKey(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (SECRET_KEY_RE.test(key)) { seen.delete(value); return key; }
    const nested = edHasSecretKey(value[key], seen);
    if (nested) { seen.delete(value); return nested; }
  }
  seen.delete(value);
  return false;
}

export function edValidatePlatform(platform) {
  if (platform === undefined || platform === null) return;
  edObject(platform, 'Article platform settings');
  if (platform.version !== 1) throw new Error('Unsupported article platform data version.');
  if (typeof platform.targetId !== 'string' || platform.targetId.length > 64 || !TARGET_ID_RE.test(platform.targetId)) {
    throw new Error('Invalid platform target ID.');
  }
  if (platform.tier !== undefined && (typeof platform.tier !== 'string' || !/^[a-z0-9-]{1,32}$/.test(platform.tier))) {
    throw new Error('Invalid platform tier.');
  }
  if (platform.metadata !== undefined) {
    edObject(platform.metadata, 'Platform metadata');
    for (const [k, v] of Object.entries(platform.metadata)) {
      if (k === 'tags') {
        if (!Array.isArray(v) || v.some(t => typeof t !== 'string')) throw new Error('Invalid platform tags.');
      } else if (k === 'custom') {
        edObject(v, 'Platform custom metadata');
      } else if (v !== undefined && v !== null && typeof v !== 'string') {
        throw new Error('Invalid platform metadata field: ' + k + '.');
      }
    }
  }
  if (platform.formatOptions !== undefined) {
    edObject(platform.formatOptions, 'Platform format options');
    const fo = platform.formatOptions;
    if (fo.threadNumbering !== undefined && !['none', 'suffix-slash', 'prefix-slash', 'prefix-dot', 'thread-emoji', 'custom'].includes(fo.threadNumbering)) {
      throw new Error('Invalid thread numbering mode.');
    }
    if (fo.includeNumberOnFirst !== undefined && typeof fo.includeNumberOnFirst !== 'boolean') {
      throw new Error('Invalid includeNumberOnFirst option.');
    }
    if (fo.applyClarityDefaults !== undefined && typeof fo.applyClarityDefaults !== 'boolean') {
      throw new Error('Invalid applyClarityDefaults option.');
    }
    for (const sf of ['customNumberingTemplate', 'signOffId', 'ctaId']) {
      if (fo[sf] !== undefined && fo[sf] !== null && typeof fo[sf] !== 'string') {
        throw new Error('Invalid format option: ' + sf + '.');
      }
    }
  }
}

export function edValidateSourceLink(sourceLink) {
  if (sourceLink === undefined || sourceLink === null) return;
  edObject(sourceLink, 'Source link');
  if (sourceLink.version !== 1) throw new Error('Unsupported source link version.');
  if (typeof sourceLink.sourceArticleId !== 'string' || !VALID_ID_RE.test(sourceLink.sourceArticleId)) {
    throw new Error('Invalid source article ID.');
  }
  for (const field of ['sourceTitle', 'sourceBodyHash', 'relation', 'createdAt']) {
    edString(sourceLink[field], 'Source link ' + field);
  }
  if (sourceLink.sourceCheckpointId !== undefined && sourceLink.sourceCheckpointId !== null && typeof sourceLink.sourceCheckpointId !== 'string') {
    throw new Error('Invalid source checkpoint ID.');
  }
}

export function edValidateStyleOverrides(overrides) {
  if (overrides === undefined || overrides === null) return;
  edObject(overrides, 'Article style overrides');
  if (overrides.version !== 1) throw new Error('Unsupported style overrides version.');
  if (overrides.basePresetId !== undefined && overrides.basePresetId !== null && !['clear', 'essay'].includes(overrides.basePresetId)) {
    throw new Error('Invalid base preset ID.');
  }
  for (const objField of ['styleTargets', 'proofreading', 'rules', 'ruleStates', 'vocabularyDelta', 'formatting']) {
    if (overrides[objField] !== undefined) edObject(overrides[objField], 'Style override ' + objField);
  }
}

export function edValidatePublications(publications) {
  if (publications === undefined || publications === null) return;
  if (!Array.isArray(publications)) throw new Error('Article publications must be an array.');
  const seen = new Set();
  for (const rec of publications) {
    edObject(rec, 'Publication receipt');
    if (typeof rec.receiptId !== 'string' || !rec.receiptId || seen.has(rec.receiptId)) {
      throw new Error('Missing or duplicate publication receipt ID.');
    }
    seen.add(rec.receiptId);
    for (const f of ['connectorId', 'connectorName', 'platformId', 'targetId', 'mode', 'status', 'contentHash', 'publishedAt', 'updatedAt']) {
      edString(rec[f], 'Receipt ' + f);
    }
    if (!['draft', 'published', 'scheduled', 'partial', 'handoff', 'failed'].includes(rec.status)) {
      throw new Error('Invalid publication receipt status.');
    }
    for (const opt of ['authorId', 'externalId', 'externalUrl', 'revisionToken', 'checkpointId']) {
      if (rec[opt] !== undefined && rec[opt] !== null && typeof rec[opt] !== 'string') {
        throw new Error('Invalid receipt ' + opt + '.');
      }
    }
    if (rec.readOnly !== undefined && typeof rec.readOnly !== 'boolean') {
      throw new Error('Invalid receipt readOnly flag.');
    }
    if (rec.chunks !== undefined && !Array.isArray(rec.chunks)) {
      throw new Error('Invalid receipt chunks.');
    }
  }
}

function edExtensionFields(value, allowImmutable = true) {
  if (value.authorId !== undefined && value.authorId !== null) {
    if (typeof value.authorId !== 'string' || !VALID_ID_RE.test(value.authorId)) throw new Error('Invalid article author ID.');
  }
  if (value.styleOverrides !== undefined) edValidateStyleOverrides(value.styleOverrides);
  if (value.platform !== undefined) edValidatePlatform(value.platform);
  if (allowImmutable) {
    if (value.publications !== undefined) edValidatePublications(value.publications);
    if (value.sourceLink !== undefined) edValidateSourceLink(value.sourceLink);
  }
}

function edReviewFields(value) {
  for (const field of ['ignoredRuleIds', 'ignoredTerms', 'personalWords', 'dismissedNotes']) {
    if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].some(v => typeof v !== 'string'))) throw new Error('Invalid article ' + field + '.');
  }
  if (value.modeId !== undefined) edString(value.modeId, 'Writing profile');
  if (value.ruleOverrides !== undefined) edObject(value.ruleOverrides, 'Article rule overrides');
  if (value.reviewSettings !== undefined) edValidateReviewSettings(value.reviewSettings);
}
function edValidateReviewSettings(settings) {
  edObject(settings, 'Article review settings');
  const fields = ['activeProfile', 'profiles', 'spelling', 'grammar', 'proofreadingDialect', 'includeQuotes', 'voice', 'formatting'];
  for (const key of Object.keys(settings)) if (!fields.includes(key)) throw new Error('Unsupported article review setting: ' + key + '.');
  if (settings.activeProfile !== undefined && !['clear', 'essay'].includes(settings.activeProfile)) throw new Error('Invalid active article profile.');
  if (settings.proofreadingDialect !== undefined && !['american', 'british', 'australian', 'canadian', 'indian'].includes(settings.proofreadingDialect)) throw new Error('Invalid article proofreading dialect.');
  for (const field of ['spelling', 'grammar', 'includeQuotes']) {
    if (settings[field] !== undefined && typeof settings[field] !== 'boolean') throw new Error('Invalid article ' + field + ' setting.');
  }
  if (settings.voice !== undefined) edObject(settings.voice, 'Article voice settings');
  if (settings.formatting !== undefined) edObject(settings.formatting, 'Article formatting settings');
  if (settings.profiles === undefined) return;
  edObject(settings.profiles, 'Article profiles');
  const ranges = { targetGrade: [1, 35], yellowWords: [5, 100], redWords: [8, 150], yellowGrade: [1, 30], redGrade: [2, 35], minGradeWords: [5, 100] };
  const rules = ['passive', 'adverb', 'intensifier', 'wordiness', 'filler', 'simpler', 'repeated', 'todo', 'hedge'];
  for (const [id, profile] of Object.entries(settings.profiles)) {
    if (!['clear', 'essay'].includes(id)) throw new Error('Unsupported article profile: ' + id + '.');
    edObject(profile, 'Article profile');
    for (const [key, value] of Object.entries(profile)) {
      if (key === 'rules') {
        edObject(value, 'Article profile rules');
        for (const [rule, setting] of Object.entries(value)) {
          if (!rules.includes(rule) || ![true, false, 'normal', 'strict', ...(rule === 'hedge' ? ['off', 'note'] : [])].includes(setting)) throw new Error('Invalid article profile rule: ' + rule + '.');
        }
      } else if (!Object.hasOwn(ranges, key) || !Number.isFinite(value) || value < ranges[key][0] || value > ranges[key][1]) throw new Error('Invalid article profile threshold: ' + key + '.');
    }
    const defaults = id === 'essay' ? { yellowWords: 35, redWords: 55, yellowGrade: 14, redGrade: 18 } : { yellowWords: 25, redWords: 40, yellowGrade: 12, redGrade: 16 };
    const effective = { ...defaults, ...profile };
    if (effective.yellowWords > effective.redWords || effective.yellowGrade > effective.redGrade) throw new Error('Article profile thresholds are out of order.');
  }
}
function edValidateState(value, snapshot = false) {
  if (value === undefined) return;
  edObject(value, 'Editorial material');
  if (value.version !== 1) throw new Error('This editorial data version is not supported. Export the complete working copy before using a newer application.');
  if (snapshot && Object.hasOwn(value, 'checkpoints')) throw new Error('A checkpoint must not contain checkpoint history.');
  if (value.nextStep !== undefined) edString(value.nextStep, 'Next step');
  if (value.anchorBody !== undefined) edString(value.anchorBody, 'Anchor source');
  const ids = new Set();
  for (const kind of ['notes', 'cuts', 'keeps', 'preserves', 'checkpoints']) {
    if (value[kind] === undefined) continue;
    if (!Array.isArray(value[kind])) throw new Error('Invalid editorial ' + kind + '.');
    for (const record of value[kind]) {
      edRecord(record, kind, ids);
      if (kind === 'notes') {
        edString(record.text, 'Note');
        if (record.anchor !== null) edValidateAnchor(record.anchor);
      } else if (kind === 'preserves') {
        edString(record.reason, 'Preserve reason'); edValidateAnchor(record.anchor);
      } else if (kind === 'keeps') {
        edString(record.ruleId, 'Kept rule'); edValidateAnchor(record.anchor);
      } else if (kind === 'cuts') {
        for (const field of ['text', 'sourceArticleId', 'sourceTitle', 'before', 'after']) edString(record[field], 'Cut ' + field);
        if (!Array.isArray(record.annotations)) throw new Error('Invalid captured cut annotations.');
        for (const note of record.annotations) {
          edObject(note, 'Captured cut annotation');
          if (!['note', 'preserve'].includes(note.kind)) throw new Error('Invalid captured annotation type.');
          edString(note.text, 'Captured annotation');
        }
      } else {
        const copy = record.snapshot;
        edString(record.name, 'Checkpoint name'); edObject(copy, 'Checkpoint snapshot');
        edString(copy.title, 'Checkpoint title'); edString(copy.body, 'Checkpoint body'); edReviewFields(copy);
        if (copy.editorial === undefined) throw new Error('Checkpoint editorial material is missing.');
        edValidateState(copy.editorial, true);
      }
    }
  }
  if (value.alternative !== undefined && value.alternative !== null) {
    const alternative = value.alternative;
    edRecord(alternative, 'Alternative', ids);
    for (const field of ['articleId', 'baseTitle', 'baseBody', 'original', 'replacement']) edString(alternative[field], 'Alternative ' + field);
    if (!['draft', 'applied'].includes(alternative.status) || !Number.isInteger(alternative.from) || !Number.isInteger(alternative.to) ||
        alternative.from < 0 || alternative.to <= alternative.from || alternative.to > alternative.baseBody.length ||
        alternative.baseBody.slice(alternative.from, alternative.to) !== alternative.original) throw new Error('Invalid alternative source selection.');
  }
}

export function edValidate(editorial) {
  if (editorial !== undefined) edSafeJSON(editorial);
  edValidateState(editorial);
  return true;
}
export function edValidateArticle(article) {
  edObject(article, 'Article'); edSafeJSON(article);
  if (typeof article.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(article.id)) throw new Error('Invalid article ID.');
  for (const field of ['title', 'body', 'createdAt', 'updatedAt']) edString(article[field], 'Article ' + field);
  edReviewFields(article); edExtensionFields(article, true); edValidateState(article.editorial);
  if (article.platform !== undefined || article.styleOverrides !== undefined || article.publications !== undefined || article.sourceLink !== undefined || article.authorId !== undefined) {
    const badKey = edHasSecretKey(article);
    if (badKey) throw new Error('Article data must not contain secret field: ' + badKey + '.');
  }
  return true;
}
export function edEnsure(article) {
  edValidate(article.editorial);
  if (article.editorial === undefined) article.editorial = { ...edEmpty(), anchorBody: article.body };
  else {
    const defaults = edEmpty();
    for (const field of Object.keys(defaults)) if (article.editorial[field] === undefined) article.editorial[field] = defaults[field];
  }
  return article.editorial;
}
export function edAnchor(text, from, to) {
  if (typeof text !== 'string' || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > text.length) throw new Error('Select a passage first.');
  return { from, to, exactText: text.slice(from, to), before: text.slice(Math.max(0, from - 48), from), after: text.slice(to, to + 48), detached: false };
}
function edOccurrences(text, exactText) {
  const result = [];
  let from = text.indexOf(exactText);
  while (from >= 0) { result.push(from); from = text.indexOf(exactText, from + 1); }
  return result;
}
function edContextMatches(text, from, anchor) {
  const to = from + anchor.exactText.length;
  return (anchor.before ? text.slice(Math.max(0, from - anchor.before.length), from) === anchor.before : from === 0) &&
    (anchor.after ? text.slice(to, to + anchor.after.length) === anchor.after : to === text.length);
}
function edAttach(anchor, text, from) {
  Object.assign(anchor, edAnchor(text, from, from + anchor.exactText.length));
}
function edAnchoredRecords(editorial) {
  return [...editorial.notes, ...editorial.preserves, ...editorial.keeps].filter(record => record.anchor);
}

// A textarea input is represented by one changed interval. We can prove offsets
// outside that interval; everything within it needs source/context validation.
export function edRemap(article, oldBody, newBody) {
  const editorial = edEnsure(article);
  if (typeof oldBody !== 'string' || typeof newBody !== 'string') throw new Error('Anchor update requires article text.');
  if (oldBody === newBody) { editorial.anchorBody = newBody; return editorial; }
  const anchored = edAnchoredRecords(editorial);
  if (!anchored.length) { editorial.anchorBody = newBody; return editorial; }
  let prefix = 0;
  while (prefix < oldBody.length && prefix < newBody.length && oldBody[prefix] === newBody[prefix]) prefix++;
  let oldEnd = oldBody.length, newEnd = newBody.length;
  while (oldEnd > prefix && newEnd > prefix && oldBody[oldEnd - 1] === newBody[newEnd - 1]) { oldEnd--; newEnd--; }
  const delta = newEnd - oldEnd;
  for (const record of anchored) {
    const anchor = record.anchor;
    const wasValid = !anchor.detached && oldBody.slice(anchor.from, anchor.to) === anchor.exactText;
    const candidates = edOccurrences(newBody, anchor.exactText);
    const oldCandidates = edOccurrences(oldBody, anchor.exactText);
    const contextual = candidates.filter(from => edContextMatches(newBody, from, anchor));
    // Identical insertion/deletion can make the longest common prefix look as
    // if a different occurrence survived. A changed occurrence count needs
    // independent context, even when the inferred edit lies outside the range.
    if (Math.max(oldCandidates.length, candidates.length) > 1 && candidates.length !== oldCandidates.length) {
      if (contextual.length === 1) edAttach(anchor, newBody, contextual[0]);
      else anchor.detached = true;
      continue;
    }
    let mapped = null;
    if (wasValid && anchor.to <= prefix) mapped = anchor.from;
    else if (wasValid && anchor.from >= oldEnd) mapped = anchor.from + delta;
    if (mapped !== null && newBody.slice(mapped, mapped + anchor.exactText.length) === anchor.exactText) {
      edAttach(anchor, newBody, mapped); continue;
    }
    // Unique text alone cannot identify a deleted occurrence when another
    // identical passage survives. Require either unique source or full context.
    if (contextual.length === 1) edAttach(anchor, newBody, contextual[0]);
    else if (wasValid && oldCandidates.length === 1 && candidates.length === 1) edAttach(anchor, newBody, candidates[0]);
    else anchor.detached = true;
  }
  editorial.anchorBody = newBody;
  return editorial;
}
export function edReconcile(article) {
  const editorial = edEnsure(article);
  if (editorial.anchorBody !== undefined && editorial.anchorBody !== article.body) return edRemap(article, editorial.anchorBody, article.body);
  for (const record of edAnchoredRecords(editorial)) {
    const anchor = record.anchor;
    const candidates = edOccurrences(article.body, anchor.exactText);
    if (editorial.anchorBody === article.body && !anchor.detached && article.body.slice(anchor.from, anchor.to) === anchor.exactText) continue;
    const contextual = candidates.filter(from => edContextMatches(article.body, from, anchor));
    if (contextual.length === 1) edAttach(anchor, article.body, contextual[0]);
    else anchor.detached = true;
  }
  editorial.anchorBody = article.body;
  return editorial;
}
export function edAlternativeStale(article) {
  const alternative = article.editorial && article.editorial.alternative;
  return !!alternative && (alternative.status !== 'draft' || alternative.articleId !== article.id || alternative.baseTitle !== article.title || alternative.baseBody !== article.body);
}
const CHECKPOINT_EXT_FIELDS = ['modeId', 'reviewSettings', 'ruleOverrides', 'ignoredRuleIds', 'ignoredTerms', 'personalWords', 'dismissedNotes', 'authorId', 'styleOverrides', 'platform'];

export function edCheckpoint(article, name, id, now) {
  edValidateArticle(article);
  const snapshot = { title: article.title, body: article.body };
  for (const field of CHECKPOINT_EXT_FIELDS) {
    if (article[field] !== undefined) snapshot[field] = edClone(article[field]);
  }
  snapshot.editorial = edClone(edEnsure(article));
  delete snapshot.editorial.checkpoints;
  const result = { id, name, createdAt: now, updatedAt: now, snapshot };
  edValidate({ ...edEmpty(), checkpoints: [result] });
  return result;
}
export function edRestoreCheckpoint(article, checkpoint) {
  edValidateArticle(article);
  edValidate({ ...edEmpty(), checkpoints: [checkpoint] });
  const next = edClone(article), history = edClone(edEnsure(article).checkpoints);
  const keptPublications = article.publications !== undefined ? edClone(article.publications) : undefined;
  const keptSourceLink = article.sourceLink !== undefined ? edClone(article.sourceLink) : undefined;
  for (const field of CHECKPOINT_EXT_FIELDS) delete next[field];
  for (const field of ['title', 'body', ...CHECKPOINT_EXT_FIELDS, 'editorial']) {
    if (checkpoint.snapshot[field] !== undefined) next[field] = edClone(checkpoint.snapshot[field]);
  }
  if (keptPublications !== undefined) next.publications = keptPublications;
  else delete next.publications;
  if (keptSourceLink !== undefined) next.sourceLink = keptSourceLink;
  else delete next.sourceLink;
  next.editorial.checkpoints = history;
  edReconcile(next);
  return next;
}
export function edWorkingCopy(article, authorProfileSnapshot = undefined) {
  edValidateArticle(article);
  const env = { app: 'blunted-article', version: 1, article: edClone(article) };
  if (authorProfileSnapshot !== undefined && authorProfileSnapshot !== null) {
    if (edHasSecretKey(authorProfileSnapshot)) throw new Error('Author profile snapshot must not contain secrets.');
    env.authorProfileSnapshot = edClone(authorProfileSnapshot);
  }
  return env;
}
export function edImportWorkingCopy(value, newId) {
  edObject(value, 'Working copy');
  if (value.app !== 'blunted-article' || value.version !== 1) throw new Error('Not a supported blunted working copy.');
  edValidateArticle(value.article);
  if (typeof newId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(newId)) throw new Error('Invalid imported article ID.');
  const article = edClone(value.article);
  article.id = newId;
  delete article.trashedAt;
  if (Array.isArray(article.publications)) {
    article.publications = article.publications.map(rec => ({ ...rec, readOnly: true }));
  }
  const editorial = edEnsure(article);
  if (editorial.alternative) editorial.alternative.articleId = newId;
  for (const checkpoint of editorial.checkpoints) {
    if (checkpoint.snapshot.editorial.alternative) checkpoint.snapshot.editorial.alternative.articleId = newId;
  }
  edReconcile(article);
  return article;
}
