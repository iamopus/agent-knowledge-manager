import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/embeddings/voyage.js', () => ({
  embed: vi.fn(),
  VOYAGE_MODEL: 'voyage-3',
  EMBEDDING_DIM: 1024,
}));

vi.mock('../../src/core/db/repositories/notesRepo.js', () => ({
  notesRepo: {
    create: vi.fn(),
    findById: vi.fn(),
    list: vi.fn(),
    delete: vi.fn(),
    semanticSearch: vi.fn(),
  },
}));

vi.mock('../../src/core/extractor/extractorAgent.js', () => ({
  extractFromNote: vi.fn(),
}));

const { embed } = await import('../../src/core/embeddings/voyage.js');
const { notesRepo } = await import('../../src/core/db/repositories/notesRepo.js');
const { extractFromNote } = await import('../../src/core/extractor/extractorAgent.js');
const { ingestNote, searchNotes, listNotes } =
  await import('../../src/core/services/notesService.js');

const embedMock = vi.mocked(embed);
const repoSearchMock = vi.mocked(notesRepo.semanticSearch);
const repoListMock = vi.mocked(notesRepo.list);
const extractMock = vi.mocked(extractFromNote);

const fakeNote = () => ({
  id: 1,
  userId: 1,
  content: 'lactose-free latte',
  source: 'api' as const,
  embeddingModel: 'voyage-3',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  tags: [],
});

const fakeSummary = () => ({
  noteId: 1,
  note: fakeNote(),
  entities: [],
  facts: [],
  replacedFacts: [],
  steps: [],
});

const fakeEmbedding = (): number[] => Array.from({ length: 1024 }, () => 0);

describe('notesService', () => {
  beforeEach(() => {
    embedMock.mockReset();
    repoSearchMock.mockReset();
    repoListMock.mockReset();
    extractMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('ingestNote (through the extractor agent)', () => {
    it('calls extractFromNote with the right parameters', async () => {
      extractMock.mockResolvedValueOnce(fakeSummary());

      const summary = await ingestNote({ content: 'coffee', source: 'api' });

      expect(extractMock).toHaveBeenCalledWith({
        userId: 1,
        content: 'coffee',
        source: 'api',
      });
      expect(summary.noteId).toBe(1);
    });

    it('passes tags to the extractor', async () => {
      extractMock.mockResolvedValueOnce(fakeSummary());
      await ingestNote({ content: 'coffee', source: 'telegram', tags: ['drinks'] });
      expect(extractMock).toHaveBeenCalledWith(
        expect.objectContaining({ source: 'telegram', tags: ['drinks'] }),
      );
    });

    it('passes an extractor error up', async () => {
      extractMock.mockRejectedValueOnce(new Error('extractor down'));
      await expect(ingestNote({ content: 'x', source: 'api' })).rejects.toThrow('extractor down');
    });
  });

  describe('searchNotes', () => {
    it('embeds the query as a query (not a document) and calls semanticSearch', async () => {
      const embedding = fakeEmbedding();
      embedMock.mockResolvedValueOnce(embedding);
      repoSearchMock.mockResolvedValueOnce([{ note: fakeNote(), similarity: 0.91 }]);

      const items = await searchNotes({ query: 'beverages', limit: 5 });

      expect(embedMock).toHaveBeenCalledWith('beverages', 'query');
      expect(repoSearchMock).toHaveBeenCalledWith({
        userId: 1,
        queryEmbedding: embedding,
        limit: 5,
      });
      expect(items).toHaveLength(1);
      expect(items[0]?.similarity).toBeCloseTo(0.91);
    });

    it('default limit = 10', async () => {
      embedMock.mockResolvedValueOnce(fakeEmbedding());
      repoSearchMock.mockResolvedValueOnce([]);
      await searchNotes({ query: 'x' });
      expect(repoSearchMock).toHaveBeenCalledWith(expect.objectContaining({ limit: 10 }));
    });
  });

  describe('listNotes', () => {
    it('default limit/offset, passed to the repo', async () => {
      repoListMock.mockResolvedValueOnce({ items: [], total: 0 });
      const res = await listNotes();
      expect(repoListMock).toHaveBeenCalledWith({ userId: 1, limit: 20, offset: 0 });
      expect(res).toEqual({ items: [], total: 0, limit: 20, offset: 0 });
    });
  });
});
