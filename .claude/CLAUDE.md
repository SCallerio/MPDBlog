# Under Pressure (MPDBlog)

Jekyll blog published with GitHub Pages at https://scallerio.github.io/MPDBlog
(`url` + `baseurl` in `_config.yml`). Posts live in `_posts/`, charts and data
pipelines in `script/` and `data/processed/`.

## SEO

Use the **OpenSEO** plugin (https://openseo.so, enabled in `.claude/settings.json`)
for all SEO work on this site: keyword research, site audits, competitor and
backlink research, rank tracking and AI visibility.

- First time on a machine: run `/plugin` and accept the OpenSEO install, then
  sign in when the `openseo` MCP server asks (OAuth, no API key).
- If the OpenSEO project for this site has no context yet, run the
  `seo-project-setup` skill before any other OpenSEO skill.
- Domain to research: `scallerio.github.io/MPDBlog`. Audience: drilling and
  managed pressure drilling (MPD) engineers; topics include MPD, Vaca Muerta,
  Argentine drilling/frac activity and Gulf of Mexico wells.
- Research tools spend OpenSEO credits. Say what a call will cost before running
  it, and prefer free calls (`whoami`, `list_projects`, `get_project_context`)
  to check the connection.
- Apply on-page fixes in the Jekyll source (front matter `title`/`description`,
  `_config.yml`, `_includes/`, `_layouts/`), never in `_site/`.
