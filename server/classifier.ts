import type {
  CatalogMappingFile,
  EpisodeMappingEntry,
  UnmappedFeedItem,
} from '../src/types/podcast.ts';
import { classifyNewEpisodesWithGemini } from './geminiClassifier.ts';

/**
 * Provider-agnostic interface for classifying unmapped RSS episodes into
 * canonical catalog mapping entries. Implement this interface to plug in
 * alternative LLM providers (OpenAI, Anthropic, local Ollama, etc.).
 */
export interface EpisodeClassifier {
  readonly name: string;
  isConfigured(): boolean;
  classifyBatch(
    items: UnmappedFeedItem[],
    mapping: CatalogMappingFile
  ): Promise<Record<string, EpisodeMappingEntry>>;
}

export function createGeminiClassifier(): EpisodeClassifier {
  return {
    name: `gemini (${process.env.GEMINI_MODEL?.trim() || 'gemini-helium'})`,
    isConfigured: () => Boolean(process.env.GEMINI_API_KEY?.trim()),
    classifyBatch: (items, mapping) => classifyNewEpisodesWithGemini(items, mapping),
  };
}

export function createDefaultClassifier(): EpisodeClassifier {
  return createGeminiClassifier();
}
