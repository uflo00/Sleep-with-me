import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SLEEP_FADE_WINDOW_SEC,
  SLEEP_MIN_FADE_VOLUME,
  evaluateSleepTimerClock,
  pauseSleepTimerClock,
  resumeSleepTimerClock,
} from '../src/lib/sleepTimer.ts';
import {
  INSTALL_BANNER_SNOOZE_MS,
  detectIosDevice,
  detectIosNonSafariBrowser,
  isInstallBannerSnoozed,
} from '../src/hooks/usePwaInstall.ts';

describe('Wall-clock sleep timer', () => {
  it('computes accurate remaining time and expires after a long lock-screen jump', () => {
    const startMs = 1_000_000;
    const clock = { bankedRemainingMs: 15 * 60 * 1000, playingSinceMs: startMs };

    // Mid-way check
    const mid = evaluateSleepTimerClock(clock, startMs + 5 * 60 * 1000);
    assert.equal(mid.expired, false);
    assert.equal(mid.remainingSec, 10 * 60);
    assert.equal(mid.targetVolume, 1);

    // Jump straight past deadline (simulating throttled timers on locked iOS/Android screen)
    const afterDeadline = evaluateSleepTimerClock(clock, startMs + 15 * 60 * 1000 + 250);
    assert.equal(afterDeadline.expired, true);
    assert.equal(afterDeadline.remainingSec, 0);
    assert.equal(afterDeadline.targetVolume, 1);
  });

  it('freezes remaining time while paused and resumes from the banked balance', () => {
    const startMs = 10_000;
    const running = { bankedRemainingMs: 60_000, playingSinceMs: startMs };

    const paused = pauseSleepTimerClock(running, startMs + 20_000);
    assert.equal(paused.playingSinceMs, null);
    assert.equal(paused.bankedRemainingMs, 40_000);

    // Time passing while paused must not drain the timer
    const whilePaused = evaluateSleepTimerClock(paused, startMs + 500_000);
    assert.equal(whilePaused.expired, false);
    assert.equal(whilePaused.remainingSec, 40);
    assert.equal(whilePaused.targetVolume, 1);

    const resumed = resumeSleepTimerClock(paused, startMs + 500_000);
    assert.equal(resumed.playingSinceMs, startMs + 500_000);

    const afterResume = evaluateSleepTimerClock(resumed, startMs + 530_000);
    assert.equal(afterResume.expired, false);
    assert.equal(afterResume.remainingSec, 10);
  });

  it('fades volume linearly across the final 15 seconds down to the floor', () => {
    const startMs = 50_000;
    const clock = { bankedRemainingMs: 30_000, playingSinceMs: startMs };

    // Halfway through the 15s fade window (7.5s remaining)
    const halfFade = evaluateSleepTimerClock(
      clock,
      startMs + (30 - SLEEP_FADE_WINDOW_SEC / 2) * 1000
    );
    assert.equal(halfFade.expired, false);
    assert.ok(Math.abs(halfFade.targetVolume - 0.5) < 0.001);

    // Final 100ms clamps to SLEEP_MIN_FADE_VOLUME
    const nearEnd = evaluateSleepTimerClock(clock, startMs + 29_900);
    assert.equal(nearEnd.expired, false);
    assert.equal(nearEnd.targetVolume, SLEEP_MIN_FADE_VOLUME);
  });
});

describe('PWA install detection & banner snooze', () => {
  it('detects classic iOS and desktop-mode iPadOS devices accurately', () => {
    assert.equal(
      detectIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'),
      true
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5),
      true
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0),
      false
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130.0.0.0 Mobile'),
      false
    );
  });

  it('distinguishes iOS non-Safari browsers from Safari', () => {
    assert.equal(
      detectIosNonSafariBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) CriOS/130.0.0.0'),
      true
    );
    assert.equal(
      detectIosNonSafariBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) FxiOS/130.0'),
      true
    );
    assert.equal(
      detectIosNonSafariBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
      ),
      false
    );
  });

  it('respects the 14-day install banner snooze window', () => {
    const dismissedAt = 1_700_000_000_000;
    assert.equal(isInstallBannerSnoozed(null, dismissedAt), false);
    assert.equal(isInstallBannerSnoozed(dismissedAt, dismissedAt + 1000), true);
    assert.equal(
      isInstallBannerSnoozed(dismissedAt, dismissedAt + INSTALL_BANNER_SNOOZE_MS - 1),
      true
    );
    assert.equal(
      isInstallBannerSnoozed(dismissedAt, dismissedAt + INSTALL_BANNER_SNOOZE_MS),
      false
    );
  });
});
