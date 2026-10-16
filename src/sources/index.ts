import type { SourceDef } from '../types.ts';
import { FEEDS } from '../config.ts';
import { fetchFeed } from './generic.ts';
import { fetchNature } from './nature.ts';
import { fetchScience } from './science.ts';
import { fetchGithub } from './github.ts';
import { fetchHn } from './hn.ts';
import { fetchHfPapers } from './hfpapers.ts';
import { fetchCrossref } from './crossref.ts';
import { fetchArxiv } from './arxiv.ts';
import { fetchSep } from './sep.ts';

export const SOURCES: SourceDef[] = [
  { id: 'nature', fetch: fetchNature },
  { id: 'science', fetch: fetchScience },
  { id: 'crossref', fetch: fetchCrossref },
  { id: 'arxiv', fetch: fetchArxiv },
  { id: 'hf-papers', fetch: fetchHfPapers },
  { id: 'github', fetch: fetchGithub },
  { id: 'hn', fetch: fetchHn },
  { id: 'sep', fetch: fetchSep },
  ...FEEDS.map((feed) => ({ id: feed.id, fetch: () => fetchFeed(feed) })),
];
