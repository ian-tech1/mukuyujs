const RELEASE_TAG_PATTERN = /^desktop-v1\.0\.0-build-(\d+)-(\d+)$/;

function parseDesktopReleaseTag(tag) {
  const match = typeof tag === "string" ? RELEASE_TAG_PATTERN.exec(tag) : null;
  if (!match) return null;
  return { runNumber: Number(match[1]), runAttempt: Number(match[2]) };
}

function isNewerDesktopRelease(latestTag, installedTag) {
  const latest = parseDesktopReleaseTag(latestTag);
  const installed = parseDesktopReleaseTag(installedTag);
  if (!latest || !installed) return false;
  return latest.runNumber > installed.runNumber
    || (latest.runNumber === installed.runNumber && latest.runAttempt > installed.runAttempt);
}

function findLatestDesktopRelease(releases) {
  if (!Array.isArray(releases)) return null;
  return releases
    .filter((release) => release && !release.draft && !release.prerelease && parseDesktopReleaseTag(release.tag_name))
    .reduce((newest, release) => {
      if (!newest) return release;
      const candidate = parseDesktopReleaseTag(release.tag_name);
      const current = parseDesktopReleaseTag(newest.tag_name);
      if (candidate.runNumber > current.runNumber
        || (candidate.runNumber === current.runNumber && candidate.runAttempt > current.runAttempt)) return release;
      return newest;
    }, null);
}

module.exports = { findLatestDesktopRelease, isNewerDesktopRelease, parseDesktopReleaseTag };
