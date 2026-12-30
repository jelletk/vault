// The GitHub key: a fine-grained token that may only read one repo. It stays on this device.
const KEY = 'vault.github';
export interface GithubLink { repo: string; token: string }

let link: GithubLink | null = null;
try {
  const v = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (v && typeof v.repo === 'string' && typeof v.token === 'string') link = { repo: v.repo, token: v.token };
} catch { /* not linked */ }

export const getGithub = () => link;
export function saveGithub(l: GithubLink) {
  link = l;
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage blocked: stays in memory */ }
}
export function dropGithub() {
  link = null;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Returns what is wrong with the input, or null. Classic tokens (ghp_) reach every repo, so they are refused. */
export function checkGithub(repo: string, token: string): string | null {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) return 'Schrijf de repo als eigenaar/naam, bijvoorbeeld jelletk/life-os-proef.';
  if (/^(ghp|gho|ghu|ghs|ghr)_/.test(token)) return 'Deze sleutel kan bij meer dan één repo. Maak een fine-grained sleutel; die begint met github_pat_.';
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) return 'Dit is geen fine-grained sleutel. Die begint met github_pat_.';
  return null;
}
