# Releases and production deploys

Production (AWS Lightsail) is deployed **only from a GitHub Release**, after a reviewer approves it.
Merging to `main` runs the tests and build, and nothing more. Staging (Render + Vercel) is unchanged.

| Action | What happens |
|---|---|
| Open a pull request into `staging` or `main` | `CI` runs the backend tests and the frontend build |
| Merge to `staging` / `main` | `CI` runs again; nothing is deployed to production |
| Publish a Release with a new tag (e.g. `v1.4.0`) on `main` | `Deploy to AWS Lightsail` tests that tag, then **waits for approval** |
| A reviewer clicks **Review deployments → Approve** | The server checks out the tag, builds it and reloads PM2 |
| Roll back | **Actions → Deploy to AWS Lightsail → Run workflow**, pick the older tag in **Use workflow from**, approve |

## Making a release

1. Merge `staging` into `main` as usual.
2. GitHub → **Releases → Draft a new release** → **Choose a tag** → type the new version → target `main`.
   Click **Generate release notes**, then **Publish release**.
3. Actions → the new **Deploy to AWS Lightsail** run → **Review deployments** → **Approve and deploy**.
4. Check the site. On the server, `cat /var/www/ecommerce/DEPLOYED_VERSION` shows the live tag.

Version numbers: `vMAJOR.MINOR.PATCH`. A bug fix bumps PATCH (`v1.4.1`), a new feature bumps MINOR (`v1.5.0`).
A tag that isn't on `main` is refused.

## One-time GitHub setup (needs admin on the repo)

- [ ] **Settings → Environments → New environment** → `lightsail-production` (not `Production`: that one belongs to Vercel)
  - **Required reviewers**: the people who may approve production deploys.
  - **Deployment branches and tags** → *Selected branches and tags* → add a **tag** rule `v*`.
  - Optional: move `LIGHTSAIL_IP`, `LIGHTSAIL_USER`, `LIGHTSAIL_SSH_KEY` into this environment's secrets.
- [ ] **Settings → Rules → Rulesets → New tag ruleset**: target `v*`, restrict creation, updates and
      deletion to the people who make releases.
- [ ] Optional: add the secret `LIGHTSAIL_HOST_FINGERPRINT` (the server's SSH host key fingerprint,
      `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server) so the deploy checks it is
      talking to the right server.
- [ ] **Settings → Branches**: optionally require the `CI` check to pass before merging into `staging` and `main`.

Required reviewers on environments work on public repositories, or on a paid GitHub plan for private ones.

## Good to know

- Rollback puts back the **code** only. Data changed by a release (new fields, migrated records) stays.
- The build still runs in place on the server: if it fails part-way, deploy the previous tag again.
