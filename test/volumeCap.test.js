const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  clampVolume,
  enforceRoomVolumeCap,
  calculateGroupVolumeTargets,
} = require('../src/volumeCap');

describe('Volume Safety Cap Enforcement', () => {
  it('clamps out-of-range numeric volumes cleanly', () => {
    assert.equal(clampVolume(-10), 0);
    assert.equal(clampVolume(140), 100);
    assert.equal(clampVolume(42.6), 43);
    assert.throws(() => clampVolume('not-a-number'), /finite number/);
  });

  it('caps controller volume strictly at room maxVolume', () => {
    const res = enforceRoomVolumeCap(85, 65, 'controller');
    assert.equal(res.volume, 65);
    assert.equal(res.capped, true);
    assert.equal(res.maxVolume, 65);
  });

  it('allows controller volume below or equal to room maxVolume', () => {
    const res = enforceRoomVolumeCap(50, 65, 'controller');
    assert.equal(res.volume, 50);
    assert.equal(res.capped, false);
    assert.equal(res.maxVolume, 65);
  });

  it('allows admin role to bypass room maxVolume cap up to 100', () => {
    const res = enforceRoomVolumeCap(92, 65, 'admin');
    assert.equal(res.volume, 92);
    assert.equal(res.capped, false);
    assert.equal(res.maxVolume, 65);
  });

  it('enforces per-room caps during proportional group volume scaling for controllers', () => {
    const members = [
      { uuid: 'room-a', volume: 40, maxVolume: 60 },
      { uuid: 'room-b', volume: 40, maxVolume: 100 },
    ];

    const ctrlResult = calculateGroupVolumeTargets(members, 80, 'controller');
    assert.equal(ctrlResult.anyCapped, true);
    assert.equal(ctrlResult.targets[0].volume, 60);
    assert.equal(ctrlResult.targets[0].capped, true);
    assert.equal(ctrlResult.targets[1].volume, 80);
    assert.equal(ctrlResult.targets[1].capped, false);
    assert.equal(ctrlResult.appliedGroupVolume, 70);
  });

  it('allows admin proportional group volume scaling without caps', () => {
    const members = [
      { uuid: 'room-a', volume: 40, maxVolume: 60 },
      { uuid: 'room-b', volume: 40, maxVolume: 60 },
    ];

    const adminResult = calculateGroupVolumeTargets(members, 85, 'admin');
    assert.equal(adminResult.anyCapped, false);
    assert.equal(adminResult.targets[0].volume, 85);
    assert.equal(adminResult.targets[1].volume, 85);
    assert.equal(adminResult.appliedGroupVolume, 85);
  });
});
