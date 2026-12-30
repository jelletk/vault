// Status: link one GitHub repo with a read-only key, or unlink it.
import { useState, type FormEvent } from 'react';
import { checkGithub, type GithubLink } from '../github';
import type { GithubHead } from '../sync/githubSync';
import { TRIAL_FOLDER } from '../sync/source';

const DEFAULT_REPO = 'jelletk/life-os-proef';
const KEY_URL = 'https://github.com/settings/personal-access-tokens/new?name=vault-proef&contents=read&expires_in=90';

export interface GithubProps {
  link: GithubLink | null; head: GithubHead | null; count: number; busy: boolean;
  connect: (l: GithubLink) => Promise<string | null>; disconnect: () => void;
}

export function GithubPanel({ link, head, count, busy, connect, disconnect }: GithubProps) {
  const [repo, setRepo] = useState(link?.repo ?? DEFAULT_REPO);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [replacing, setReplacing] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const l = { repo: repo.trim(), token: token.trim() };
    const wrong = checkGithub(l.repo, l.token) ?? (setError(''), await connect(l));
    if (wrong) { setError(wrong); return; }
    setToken(''); setReplacing(false);
  }

  if (link && !replacing) {
    return (
      <div className="ghpanel">
        <h2 className="sec">GitHub</h2>
        <p className="sub">Gekoppeld aan {link.repo}, alleen lezen. {count} {count === 1 ? 'notitie' : 'notities'} van GitHub.{/-proef$/i.test(link.repo) ? ` Ze staan in de map ${TRIAL_FOLDER}.` : ''}{head ? ` Laatst gecontroleerd ${new Date(head.at).toLocaleString('nl-NL')}.` : ''}</p>
        <button className="btn secondary" onClick={() => { setRepo(link.repo); setReplacing(true); }}>Nieuwe sleutel</button>
        <button className="btn secondary" onClick={disconnect}>GitHub ontkoppelen</button>
      </div>
    );
  }
  return (
    <form className="ghpanel" onSubmit={submit}>
      <h2 className="sec">GitHub koppelen</h2>
      <ol className="sub">
        <li><a href={KEY_URL} target="_blank" rel="noopener noreferrer">Maak een sleutel op GitHub</a>.</li>
        <li>Kies bij Repository access: Only select repositories, en alleen deze repo.</li>
        <li>Controleer dat bij Contents Read-only staat. Kopieer de sleutel en plak hem hier.</li>
      </ol>
      <label htmlFor="gh-repo">Repo</label>
      <input id="gh-repo" value={repo} onChange={(e) => setRepo(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <label htmlFor="gh-key">Sleutel</label>
      <input id="gh-key" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        aria-describedby="gh-err" aria-invalid={!!error} />
      <p id="gh-err" className="gherr" role="alert">{error}</p>
      <button className="btn" type="submit" disabled={busy || !token.trim()}>{busy ? 'Bezig…' : 'Koppelen'}</button>
      {link && <button className="btn secondary" type="button" onClick={() => setReplacing(false)}>Annuleren</button>}
    </form>
  );
}
