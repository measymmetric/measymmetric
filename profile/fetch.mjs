// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. With no token it prints a message and exits without an error,
// and render.mjs falls back to profile/snapshot.json.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(await readFile(path.join(DIR, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN, so nothing was fetched. The cards will use profile/snapshot.json.');
  process.exit(0);
}

const query = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions totalPullRequestContributions totalIssueContributions restrictedContributionsCount
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      totalCount
      nodes {
        name description stargazerCount primaryLanguage { name }
        languages(first: 20) { edges { size node { name } } }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
  body: JSON.stringify({ query, variables: { login: cfg.username } }),
});
if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
const json = await res.json();
if (json.errors) throw new Error(JSON.stringify(json.errors));
const u = json.data.user, cc = u.contributionsCollection;

const languages = {};
for (const r of u.repositories.nodes) for (const e of r.languages.edges) languages[e.node.name] = (languages[e.node.name] || 0) + e.size;

const data = {
  updated: new Date().toISOString().slice(0, 10),
  estimated: [],
  contributions: cc.contributionCalendar.totalContributions,
  commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
  pullRequests: cc.totalPullRequestContributions,
  issues: cc.totalIssueContributions,
  stars: u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
  publicRepos: u.repositories.totalCount,
  followers: u.followers.totalCount,
  languages,
  repos: Object.fromEntries(u.repositories.nodes.map(r => [r.name, { description: r.description, language: r.primaryLanguage?.name || null, stars: r.stargazerCount }])),
  days: cc.contributionCalendar.weeks.flatMap(w => w.contributionDays).map(d => ({ d: d.date, n: d.contributionCount })),
};

await mkdir(path.join(DIR, 'data'), { recursive: true });
await writeFile(path.join(DIR, 'data', 'github.json'), JSON.stringify(data));
console.log(`Fetched ${data.contributions} contributions for ${cfg.username}.`);
