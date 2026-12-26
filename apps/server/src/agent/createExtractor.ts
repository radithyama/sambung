import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../config.js';
import { ClaudeExtractor } from './claudeExtractor.js';
import { RuleExtractor } from './ruleExtractor.js';
import type { TaskExtractor } from './types.js';

export function createExtractor(
  config: Pick<Config, 'anthropicApiKey' | 'agentModel'>,
): TaskExtractor {
  if (!config.anthropicApiKey) return new RuleExtractor();
  const client = new Anthropic({ apiKey: config.anthropicApiKey, timeout: 15_000, maxRetries: 2 });
  return new ClaudeExtractor(client, config.agentModel);
}
