import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const webView = readFileSync(new URL('../ios/Shared/WebView.swift', import.meta.url), 'utf8');
const driver = readFileSync(new URL('../ios/Sofor/Info.plist', import.meta.url), 'utf8');
const passenger = readFileSync(new URL('../ios/Yolcu/Info.plist', import.meta.url), 'utf8');

assert.match(webView, /requestMediaCapturePermissionFor origin: WKSecurityOrigin/);
assert.match(webView, /WebView\.isOwnHost\(origin\.host\)/);
assert.match(webView, /origin\.protocol\.lowercased\(\) == "https"/);
assert.match(webView, /frame\.isMainFrame/);
assert.match(webView, /type == \.camera/);
assert.match(webView, /decisionHandler\(\.prompt\)/);
assert.match(webView, /decisionHandler\(\.deny\)/);
assert.match(driver, /<key>NSCameraUsageDescription<\/key>/);
assert.match(passenger, /<key>NSCameraUsageDescription<\/key>/);
console.log('iOS kamera izin denetimleri başarılı.');
