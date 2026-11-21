// The agent user guide (PDF), built from docs/manuals/agent-guide by tool/build.sh.
// It lives under /downloads/ on purpose: the Android agent app hands any /downloads/ link to the phone's
// browser, which can open a PDF. Its own WebView cannot. Bump `v` when the file changes so phones fetch the new one.
export const AGENT_GUIDE_URL = '/downloads/vochus-agent-guide.pdf?v=2026-11-21'
