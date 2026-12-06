/* The landing page's words. Each is an HTML fragment; a page's template places
   them with {{name}}. Kept plain: the README's voice, no dashes for pauses. */

const REPO = 'https://github.com/exvanitas/desktop-buddies';
export const DISCORD = 'https://discord.gg/HNhFu4bDNj';
/* Rumi is a download on the release she came with. */
export const RUMI_TAG = 'v1.1.0';
/* winget's listing waits on Microsoft's review; true once `winget install` finds it. */
export const WINGET = false;

export function links(version) {
  const tag = `v${version}`, at = `${REPO}/releases/download/${tag}`;
  return {
    repo: REPO, discord: DISCORD, releases: `${REPO}/releases`, release: `${REPO}/releases/tag/${tag}`,
    setup: `${at}/desktop-buddies-${version}-setup-x64.exe`,
    zip: `${at}/desktop-buddies-${version}-windows-x64.zip`,
    rumi: `${REPO}/releases/download/${RUMI_TAG}/Rumi.buddy`,
    eslezer: 'https://github.com/Eslezer'
  };
}

export function content({ version, rumi }) {
  const l = links(version);
  /* shown only once winget finds it */
  const winget = WINGET ? '<p class="winget"><span>Or with winget:</span> <code>winget install --id exvanitas.DesktopBuddies -e</code></p>' : '';
  return {
    version,
    tagline: 'Little characters that live on your Windows desktop.',
    lede: '<p class="lede">They walk along your windows, climb the sides, nap, chat and get thrown about. Make your own from one picture.</p>',
    /* one filled button; the zip is the quieter choice beside it */
    cta: `<div class="cta">
  <a class="btn go" href="${l.setup}">Download for Windows</a>
  <a class="alt" href="${l.zip}">or the portable zip</a>
</div>
<p class="fine">Version <a href="${l.release}">${version}</a> for Windows 10 and 11, 64-bit. Free, open source, no telemetry. Not signed yet: <a href="/docs/install/#windows-warnings">if Windows warns</a>.</p>`,
    download: `<div class="cta">
  <a class="btn go" href="${l.setup}">Download for Windows</a>
  <a class="btn" href="${l.zip}">Portable zip</a>
</div>
<ul class="dl">
  <li><b>The installer</b> installs for you alone, with no admin prompt, and adds Desktop Buddies to the Start menu.</li>
  <li><b>The portable zip:</b> unzip the whole folder somewhere you'll keep it, and run <code>desktop-buddies.exe</code> with the <code>app</code> folder beside it.</li>
</ul>
<p class="fine">Version ${version}, from <a href="${l.release}">its release on GitHub</a>.</p>
${winget}
<p class="note">The downloads aren't signed yet. Windows may say "Windows protected your PC": click More info, then Run anyway. <a href="/docs/install/">Installing</a> has the rest.</p>`,
    does: `<ul class="does">
  <li><b>Walk on your windows,</b> and ride along when you move one. One world spans all your monitors.</li>
  <li><b>Climb the sides</b> and hang underneath, and crawl along the top of the screen.</li>
  <li><b>Nap, sing, dance</b> and eat a snack, and say what's on their mind.</li>
  <li><b>Get picked up</b> and thrown. They land. Mostly.</li>
  <li><b>Meet each other:</b> a wave, a hug, or a bump and a sorry.</li>
  <li><b>Chase your mouse</b> when you ask, and take a treat from your right-click.</li>
</ul>`,
    make: `<ul class="make">
  <li><b>The Maker.</b> One picture is enough to start. Add frames for each pose, write what she says for each mood, and try her on your screen. <a href="/docs/maker/">How it works</a></li>
  <li><b>Shimeji.</b> Drag a Shimeji folder onto the Manager, and it's a new buddy.</li>
  <li><b>Make smaller.</b> Turns her poses into animated AVIF, which can make her a third of the size or less.</li>
  <li><b>Share her.</b> A buddy is one <code>.buddy</code> file. Export, send, import.</li>
</ul>`,
    manager: '<p>The Manager is home. Call buddies out and send them home, call more copies, and import, export or delete them. Settings can hide name tags, quiet every buddy, keep them off windows or off one program, and start the app with Windows. <a href="/docs/manager/">More</a></p>',
    rumi: `<p><b>Rumi</b> is the mascot, by <a href="${l.eslezer}">Eslezer</a>: more than 40 poses, and her own lines.${rumi ? ' She\'s the one on this page.' : ''}</p>
<p class="fine">Rumi.buddy, ${rumi ? rumi.size : '4.7 MB'}, for Desktop Buddies ${rumi ? rumi.needs : '1.0.1'} or later. In the Manager, choose Import, or drag her in.</p>
<div class="cta"><a class="btn" href="${rumi ? rumi.href : l.rumi}"${rumi ? ' download' : ''}>Download Rumi</a></div>`,
    privacy: '<p>The app has no accounts, ads, analytics, update checks or telemetry, and sends nothing on its own. Its one download is an AVIF encoder, fetched only when you click Make smaller. <a href="/docs/privacy/">App privacy</a></p>',
    credits: `<ul class="credits">
  <li>Desktop Buddies is Yarrow's project. She created it, and the original engine and web maker are hers.</li>
  <li>The logo, banner and tray icons are drawn by <a href="${l.eslezer}">Eslezer</a>. Rumi is by Eslezer too.</li>
  <li>Pip, the Maker's sample, is drawn in code, and comes with the Maker.</li>
</ul>`,
    links: `<ul class="links">
  <li><a href="${l.repo}">GitHub</a></li>
  <li><a href="${l.discord}">Discord</a></li>
  <li><a href="/docs/">Docs</a></li>
  <li><a href="${l.repo}/blob/main/CHANGELOG.md">Changelog</a></li>
</ul>`,
    community: `<p>Questions, bugs and your buddies: the <a href="${l.discord}">Milliways Discord</a>, in #desktop-buddies. <a href="${l.repo}/issues">GitHub issues</a> work too.</p>`,
    licence: `<p class="fine">The code is under the MIT licence. The name, the mascot, the logo, the banner, the tray icons and Rumi are not: see <a href="${l.repo}/blob/main/TRADEMARKS.md">TRADEMARKS</a>.</p>`
  };
}

/* The footer, the same on every page. `ga`: the site counts visits. */
export function footer({ version, ga }) {
  const l = links(version);
  return `<footer class="foot">
  <p><a href="/">Desktop Buddies</a> · <a href="/gallery/">Gallery</a> · <a href="/docs/">Docs</a> · <a href="${l.repo}">GitHub</a> · <a href="${l.discord}">Discord</a> · <a href="/privacy/">Website privacy</a></p>
  <p>${ga ? 'This site counts visits with Google Analytics. <a href="/privacy/">Website privacy</a> says what, and how to turn it off.' : 'This site has no analytics and sets no cookies.'}</p>
  <p>Art by <a href="${l.eslezer}">Eslezer</a>. Code under the MIT licence.</p>
</footer>`;
}
