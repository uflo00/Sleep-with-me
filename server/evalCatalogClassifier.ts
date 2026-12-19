import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type { CatalogMappingFile, EpisodeMappingEntry, UnmappedFeedItem } from '../src/types/podcast.ts';
import { classifyNewEpisodesWithGemini, findPossibleDuplicateCandidates } from './geminiClassifier.ts';
import { readMappingFile } from './mappingStore.ts';

interface EvalCase {
  name: string;
  item: UnmappedFeedItem;
  holdOutIds: string[];
  expectedCandidateIds: string[];
  expectedSeries: string;
  expectedSubSeries: string | null;
  expectedDuplicateOfId: string | null;
  expectedRemasterOfId: string | null;
  expectedLinkedToFullId?: string | null;
}

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/catalog-dedupe-eval.json');

function cloneMappingWithout(mapping: CatalogMappingFile, omitIds: Set<string>): CatalogMappingFile {
  const episodes: Record<string, EpisodeMappingEntry> = {};
  for (const [id, entry] of Object.entries(mapping.episodes)) {
    if (!omitIds.has(id)) episodes[id] = entry;
  }
  return { ...mapping, episodes };
}

async function runEval(): Promise<void> {
  process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';

  const { cases } = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as { cases: EvalCase[] };
  const fullMapping = await readMappingFile();

  // Hold out all test items simultaneously so Gemini evaluates them against the remaining real catalog
  const allHoldOutIds = new Set<string>(cases.flatMap((c) => c.holdOutIds));
  const evalMapping = cloneMappingWithout(fullMapping, allHoldOutIds);
  const items = cases.map((c) => c.item);

  console.log(
    `[eval-classifier] Running ${cases.length} real historical & edge cases against ${Object.keys(evalMapping.episodes).length} checked-in episodes...`
  );

  // 1. Check regex/heuristic candidate recall first (works even without GEMINI_API_KEY)
  let candidatePass = 0;
  for (const tc of cases) {
    const cands = findPossibleDuplicateCandidates(tc.item, evalMapping, items);
    const candIds = new Set(cands.map((c) => c.id));
    const missing = tc.expectedCandidateIds.filter((id) => !candIds.has(id));
    if (missing.length === 0) {
      candidatePass++;
    } else {
      console.error(`[candidate-MISS] ${tc.name}: missing ${missing.join(', ')}`);
    }
  }
  console.log(`[eval-classifier] Regex candidate recall: ${candidatePass}/${cases.length}`);

  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log(
      '[eval-classifier] GEMINI_API_KEY is not set — skipping live Gemini adjudication. Export GEMINI_API_KEY to run the full end-to-end Gemini eval.'
    );
    if (candidatePass < cases.length) process.exit(1);
    return;
  }

  // 2. Run all cases through Gemini in a single batch call
  const predictions = await classifyNewEpisodesWithGemini(items, evalMapping);

  let passed = 0;
  for (const tc of cases) {
    const pred = predictions[tc.item.id];
    const failures: string[] = [];

    if (!pred) {
      failures.push('missing prediction');
    } else {
      if (pred.series !== tc.expectedSeries) {
        failures.push(`series="${pred.series}" (expected "${tc.expectedSeries}")`);
      }
      if ((pred.subSeries ?? null) !== tc.expectedSubSeries) {
        failures.push(`subSeries="${pred.subSeries}" (expected "${tc.expectedSubSeries}")`);
      }
      if ((pred.duplicateOfId ?? null) !== tc.expectedDuplicateOfId) {
        failures.push(`duplicateOfId="${pred.duplicateOfId ?? null}" (expected "${tc.expectedDuplicateOfId}")`);
      }
      if ((pred.remasterOfId ?? null) !== tc.expectedRemasterOfId) {
        failures.push(`remasterOfId="${pred.remasterOfId ?? null}" (expected "${tc.expectedRemasterOfId}")`);
      }
      if (
        tc.expectedLinkedToFullId !== undefined &&
        (pred.linkedToFullId ?? null) !== tc.expectedLinkedToFullId
      ) {
        failures.push(
          `linkedToFullId="${pred.linkedToFullId ?? null}" (expected "${tc.expectedLinkedToFullId}")`
        );
      }
    }

    if (failures.length === 0) {
      passed++;
      console.log(`  PASS  ${tc.name}`);
    } else {
      console.error(`  FAIL  ${tc.name} -> ${failures.join('; ')}`);
    }
  }

  console.log(`[eval-classifier] Live Gemini scorecard: ${passed}/${cases.length} passed`);
  if (passed < cases.length || candidatePass < cases.length) {
    process.exit(1);
  }
}

runEval().catch((err) => {
  console.error('[eval-classifier] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
