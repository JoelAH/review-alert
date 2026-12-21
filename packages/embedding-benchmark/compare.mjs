import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { env, AutoModel, AutoTokenizer, FeatureExtractionPipeline } from '@huggingface/transformers';

export const localProfile = {
  provider: 'local-transformers', libraryVersion: '4.3.2', model: 'Xenova/all-MiniLM-L6-v2',
  revision: '751bff37182d3f1213fa05d7196b954e230abad9', dtype: 'q8', dimensions: 384,
  pooling: 'mean', normalize: true, pipelineVersion: 'english-benchmark-v1',
};
const reviews = [
  'The application crashes whenever I sign in.', 'After the latest update the login screen freezes.',
  'The monthly subscription costs too much.', 'I was billed twice for my annual subscription.',
  'Please add offline mode for use on flights.', 'I want to export my projects as CSV files.',
  'Battery usage is terrible and my phone overheats.', 'Opening large lists takes a long time.',
  'The gray text is hard to read against the background.', 'The settings buttons are too small to tap.',
  'The setup tutorial explained everything clearly.', 'I cannot understand the first-run setup instructions.',
];
const queries = [
  { text: 'Users cannot log in because the app stops working.', relevant: [0, 1] },
  { text: 'Complaints about subscription prices and payments.', relevant: [2, 3] },
  { text: 'Requests to work without an internet connection.', relevant: [4] },
  { text: 'The application is using too much battery.', relevant: [6] },
  { text: 'Problems reading text and tapping buttons.', relevant: [8, 9] },
  { text: 'Feedback about getting started with the app.', relevant: [10, 11] },
];
const datasetHash = createHash('sha256').update(JSON.stringify({ reviews, queries })).digest('hex');
const similarity = (a, b) => {
  if (a.length !== b.length || a.some(x => !Number.isFinite(x)) || b.some(x => !Number.isFinite(x))) throw Error('VECTOR_SHAPE');
  const norm = vector => Math.sqrt(vector.reduce((s, x) => s + x * x, 0));
  const denominator = norm(a) * norm(b);
  if (!denominator) throw Error('ZERO_VECTOR');
  return a.reduce((sum, x, i) => sum + x * b[i], 0) / denominator;
};
function score(vectors) {
  if (!Array.isArray(vectors) || vectors.length !== reviews.length + queries.length) throw Error('VECTOR_COUNT');
  let recall = 0;
  const rankings = queries.map((query, index) => {
    const top3 = reviews.map((_, row) => ({ row, value: similarity(vectors[reviews.length + index], vectors[row]) }))
      .sort((a, b) => b.value - a.value).slice(0, 3).map(x => x.row);
    recall += query.relevant.filter(row => top3.includes(row)).length / query.relevant.length;
    return top3;
  });
  return { recallAt3: recall / queries.length, rankings };
}

const args = process.argv.slice(2);
const download = args.includes('--allow-download');
const option = name => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const out = option('--out');
const hostedFile = option('--hosted-vectors');
const cache = option('--cache-dir');
if (!out || !cache || args.some((x, i) => x.startsWith('--') && !['--allow-download', '--out', '--hosted-vectors', '--cache-dir'].includes(x)) ||
    args.filter(x => x === '--allow-download').length > 1) throw Error('Use --cache-dir PATH --out PATH [--allow-download] [--hosted-vectors PATH]');
env.allowRemoteModels = download;
env.allowLocalModels = true;
env.cacheDir = resolve(cache);
// No credentials, customer data, network services, or hosted model calls here.
const started = performance.now();
// Explicit loaders keep both tokenizer and weights on the pinned revision and
// avoid pipeline auto-discovery consulting unversioned remote metadata offline.
const settings = { revision: localProfile.revision, dtype: localProfile.dtype, device: 'cpu', local_files_only: !download };
const modelLocation = download ? localProfile.model : resolve(cache, localProfile.model, localProfile.revision);
const [model, tokenizer] = await Promise.all([
  AutoModel.from_pretrained(modelLocation, settings),
  AutoTokenizer.from_pretrained(modelLocation, settings),
]);
const extractor = new FeatureExtractionPipeline({ task: 'feature-extraction', model, tokenizer });
const loadMs = performance.now() - started;
const inferenceAt = performance.now();
const tensor = await extractor([...reviews, ...queries.map(q => q.text)], { pooling: 'mean', normalize: true });
const vectors = tensor.tolist();
if (vectors.some(v => v.length !== localProfile.dimensions)) throw Error('LOCAL_DIMENSIONS');
const report = { datasetHash, labelStatus: 'synthetic-proposed-relevance', localProfile,
  examples: reviews.length, queries: queries.length, loadMs, inferenceMs: performance.now() - inferenceAt,
  memoryRssBytes: process.memoryUsage().rss, local: score(vectors), hostedComparison: null,
  note: 'Small English-only synthetic benchmark; not evidence of multilingual or production equivalence.' };
if (hostedFile) {
  const saved = JSON.parse(readFileSync(hostedFile, 'utf8'));
  if (saved.datasetHash !== datasetHash || saved.model !== 'text-embedding-3-small' || saved.dimensions !== 512 ||
      saved.vectors?.some(v => v.length !== 512)) throw Error('HOSTED_PROFILE_OR_DATASET_MISMATCH');
  // Rank each model within its own vector space. Never compare a 384-D local
  // vector against a 512-D hosted vector or mix their database profiles.
  report.hostedComparison = { model: saved.model, dimensions: saved.dimensions, ...score(saved.vectors) };
}
writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
await extractor.dispose();
console.log(JSON.stringify(report, null, 2));
