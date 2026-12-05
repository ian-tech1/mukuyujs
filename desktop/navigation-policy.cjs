"use strict";

const PORTAL_HOSTNAME = "mukuyujs.vercel.app";

function parseUrl(value) {
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
}

function isAllowedPortalUrl(value) {
  const url = parseUrl(value);
  return Boolean(
    url &&
    url.protocol === "https:" &&
    url.hostname.toLowerCase() === PORTAL_HOSTNAME &&
    url.origin === `https://${PORTAL_HOSTNAME}` &&
    !url.username &&
    !url.password,
  );
}

function isSafeHttpsUrl(value) {
  const url = parseUrl(value);
  return Boolean(url && url.protocol === "https:");
}

function isTrustedLocalUrl(value, localOrigin) {
  const target = parseUrl(value);
  const expected = parseUrl(localOrigin);
  if (!target || !expected) return false;
  if (expected.protocol !== "http:" || expected.hostname !== "127.0.0.1" || !expected.port) return false;
  return target.origin === expected.origin;
}

function isAllowedWindowUrl(value, isLocalMode, localOrigin) {
  return isLocalMode ? isTrustedLocalUrl(value, localOrigin) : isAllowedPortalUrl(value);
}

module.exports = { isAllowedPortalUrl, isAllowedWindowUrl, isSafeHttpsUrl, isTrustedLocalUrl };
