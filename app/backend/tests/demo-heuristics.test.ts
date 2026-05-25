import { describe, expect, it } from 'bun:test';

import { deriveDemoHeuristicsFromEventSets } from '../src/demo-heuristics';

describe('demo heuristics', () => {
  it('derives patrol and movement hints from recorder-shaped sessions', () => {
    const result = deriveDemoHeuristicsFromEventSets([
      {
        sessionId: 'practice-loop-01',
        events: [
          {
            createdAt: '2026-05-25T12:00:00.000Z',
            controls: { forward: true, sprint: true },
            camera: { yaw: 90, pitch: 2 },
            movement: { onGround: true, sprinting: true, jumping: false },
            playerState: { position: { x: 0, y: 64, z: 0 } },
          },
          {
            createdAt: '2026-05-25T12:00:00.500Z',
            controls: { forward: true, sprint: true, jump: true },
            camera: { yaw: 96, pitch: 2 },
            movement: { onGround: true, sprinting: true, jumping: true },
            playerState: { position: { x: 1.2, y: 64, z: 0.2 } },
          },
          {
            createdAt: '2026-05-25T12:00:01.000Z',
            controls: { right: true, sprint: true },
            camera: { yaw: 104, pitch: 2 },
            movement: { onGround: true, sprinting: true, jumping: false },
            playerState: { position: { x: 2.4, y: 64, z: 0.8 } },
          },
        ],
      },
    ]);

    expect(result.sessionCount).toBe(1);
    expect(result.movement.sampleCount).toBe(3);
    expect(result.movement.preferredPatrolRadius).toBeGreaterThanOrEqual(4);
    expect(result.movement.sprintRate).toBeGreaterThan(0.5);
    expect(result.movement.jumpWhileMovingRate).toBeGreaterThan(0);
    expect(result.exploration.dominantControls).toContain('forward');
    expect(['clockwise', 'mixed']).toContain(result.exploration.yawSweep);
    expect(result.notes.length).toBeGreaterThan(0);
  });
});

