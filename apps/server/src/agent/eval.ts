import { loadConfig } from '../config.js';
import { createExtractor } from './createExtractor.js';
import { evaluate } from './evaluate.js';
import { EXAMPLES } from './examples.js';

try {
  process.loadEnvFile();
} catch {
  // Optional.
}

const extractor = createExtractor(loadConfig());
const result = await evaluate(extractor);
const percent = (value: number) => `${Math.round(value * 100)}%`;
console.log(`Task finder: ${extractor.name}, ${EXAMPLES.length} messages`);
console.log(`Precision ${percent(result.precision)}, recall ${percent(result.recall)}`);
console.log(`Right person and date: ${percent(result.detailAccuracy)}`);
for (const { text, problem } of result.mistakes) console.log(`- ${problem}: ${text}`);
