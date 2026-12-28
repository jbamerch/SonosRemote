/**
 * Volume validation and role-based safety cap enforcement.
 * Pure functions so they can be verified directly in unit tests and reused across
 * both single-room and proportional group volume operations.
 */

function clampVolume(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new Error('Volume must be a finite number between 0 and 100');
  }
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Enforces room volume safety cap for non-admin roles.
 * - admin: allowed full 0–100 range
 * - controller (or any non-admin): strictly clamped to room's maxVolume (0–100)
 */
function enforceRoomVolumeCap(requestedVolume, maxVolume, role) {
  const desired = clampVolume(requestedVolume);
  const cap = clampVolume(maxVolume ?? 100);

  if (role === 'admin') {
    return {
      volume: desired,
      capped: false,
      maxVolume: cap,
    };
  }

  if (desired > cap) {
    return {
      volume: cap,
      capped: true,
      maxVolume: cap,
    };
  }

  return {
    volume: desired,
    capped: false,
    maxVolume: cap,
  };
}

/**
 * Scales all members of a Sonos group proportionally toward a new group average,
 * while strictly enforcing per-room safety caps for non-admin users.
 *
 * @param {Array<{uuid: string, volume: number, maxVolume?: number}>} members
 * @param {number} targetGroupVolume (0-100)
 * @param {string} role ('admin' | 'controller')
 * @returns {{ targets: Array<{uuid: string, volume: number, capped: boolean, maxVolume: number}>, anyCapped: boolean, appliedGroupVolume: number }}
 */
function calculateGroupVolumeTargets(members, targetGroupVolume, role) {
  const desiredGroup = clampVolume(targetGroupVolume);
  if (!Array.isArray(members) || members.length === 0) {
    return { targets: [], anyCapped: false, appliedGroupVolume: desiredGroup };
  }

  const currentVolumes = members.map((m) => clampVolume(m.volume ?? 0));
  const currentAvg =
    currentVolumes.reduce((sum, v) => sum + v, 0) / members.length;

  let anyCapped = false;
  const targets = members.map((member, idx) => {
    const cur = currentVolumes[idx];
    let rawNext;

    if (desiredGroup === 0) {
      rawNext = 0;
    } else if (currentAvg <= 0) {
      rawNext = desiredGroup;
    } else {
      // Proportional scaling preserving relative balance across speakers
      rawNext = Math.round((cur / currentAvg) * desiredGroup);
      // If a speaker was at 0 while others were playing and user drags up significantly, nudge it smoothly
      if (cur === 0 && desiredGroup > currentAvg) {
        rawNext = Math.round(desiredGroup - currentAvg);
      }
    }

    const enforced = enforceRoomVolumeCap(rawNext, member.maxVolume ?? 100, role);
    if (enforced.capped) anyCapped = true;

    return {
      uuid: member.uuid,
      volume: enforced.volume,
      capped: enforced.capped,
      maxVolume: enforced.maxVolume,
    };
  });

  const appliedGroupVolume = Math.round(
    targets.reduce((sum, t) => sum + t.volume, 0) / targets.length
  );

  return { targets, anyCapped, appliedGroupVolume };
}

module.exports = {
  clampVolume,
  enforceRoomVolumeCap,
  calculateGroupVolumeTargets,
};
