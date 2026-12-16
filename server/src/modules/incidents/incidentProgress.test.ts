import { describe, expect, it } from 'vitest';
import {
  departmentStageOf,
  rollupWorkingStatus,
  allDepartmentsAccepted,
  expectedDepartmentIds,
} from './incidentProgress.js';

const inv = (departmentId: string, status: string, findings = 'Findings here') => ({ departmentId, status, findings });
const review = (departmentId: string, stage: 'SUBMITTED' | 'RETURNED' | 'ACCEPTED') => ({ departmentId, stage });

describe('departmentStageOf', () => {
  it('is INVESTIGATING with no record, or an in-progress investigation', () => {
    expect(departmentStageOf('d1', [], [])).toBe('INVESTIGATING');
    expect(departmentStageOf('d1', [inv('d1', 'IN_PROGRESS')], [])).toBe('INVESTIGATING');
  });

  it('needs findings, not just a COMPLETED status, to leave INVESTIGATING', () => {
    expect(departmentStageOf('d1', [inv('d1', 'COMPLETED', '   ')], [])).toBe('INVESTIGATING');
  });

  it('is CAPA once the investigation is complete with findings and nothing is submitted', () => {
    expect(departmentStageOf('d1', [inv('d1', 'COMPLETED')], [])).toBe('CAPA');
  });

  it('reflects the review lane: submitted → UNDER_REVIEW, accepted → ACCEPTED', () => {
    expect(departmentStageOf('d1', [inv('d1', 'COMPLETED')], [review('d1', 'SUBMITTED')])).toBe('UNDER_REVIEW');
    expect(departmentStageOf('d1', [inv('d1', 'COMPLETED')], [review('d1', 'ACCEPTED')])).toBe('ACCEPTED');
  });

  it('is RETURNED (a working stage) after Quality sends it back', () => {
    expect(departmentStageOf('d1', [inv('d1', 'COMPLETED')], [review('d1', 'RETURNED')])).toBe('RETURNED');
  });

  it('judges each department independently', () => {
    const investigations = [inv('d1', 'COMPLETED'), inv('d2', 'IN_PROGRESS')];
    const reviews = [review('d1', 'SUBMITTED')];
    expect(departmentStageOf('d1', investigations, reviews)).toBe('UNDER_REVIEW');
    expect(departmentStageOf('d2', investigations, reviews)).toBe('INVESTIGATING');
  });
});

describe('rollupWorkingStatus', () => {
  const expected = ['d1', 'd2'];

  it('is UNDER_INVESTIGATION while any department is still investigating and none is ahead', () => {
    expect(rollupWorkingStatus(expected, [inv('d1', 'IN_PROGRESS'), inv('d2', 'IN_PROGRESS')], [])).toBe('UNDER_INVESTIGATION');
  });

  it('is CAPA_IN_PROGRESS once a department is writing CAPA (even if another still investigates)', () => {
    expect(rollupWorkingStatus(expected, [inv('d1', 'COMPLETED'), inv('d2', 'IN_PROGRESS')], [])).toBe('CAPA_IN_PROGRESS');
  });

  it('is PENDING_QUALITY_REVIEW as soon as one department submits, even with others still working', () => {
    expect(
      rollupWorkingStatus(expected, [inv('d1', 'COMPLETED'), inv('d2', 'IN_PROGRESS')], [review('d1', 'SUBMITTED')])
    ).toBe('PENDING_QUALITY_REVIEW');
  });

  it('is CAPA_IN_PROGRESS when a department is accepted but another is still writing CAPA', () => {
    expect(
      rollupWorkingStatus(expected, [inv('d1', 'COMPLETED'), inv('d2', 'COMPLETED')], [review('d1', 'ACCEPTED')])
    ).toBe('CAPA_IN_PROGRESS');
  });

  it('is PENDING_QUALITY_REVIEW (awaiting final close) only once every department is accepted', () => {
    expect(
      rollupWorkingStatus(
        expected,
        [inv('d1', 'COMPLETED'), inv('d2', 'COMPLETED')],
        [review('d1', 'ACCEPTED'), review('d2', 'ACCEPTED')]
      )
    ).toBe('PENDING_QUALITY_REVIEW');
  });

  it('a single returned department drops the incident back to CAPA_IN_PROGRESS', () => {
    expect(
      rollupWorkingStatus(
        expected,
        [inv('d1', 'COMPLETED'), inv('d2', 'COMPLETED')],
        [review('d1', 'ACCEPTED'), review('d2', 'RETURNED')]
      )
    ).toBe('CAPA_IN_PROGRESS');
  });
});

describe('allDepartmentsAccepted', () => {
  it('is true only when every expected department is accepted', () => {
    const investigations = [inv('d1', 'COMPLETED'), inv('d2', 'COMPLETED')];
    expect(allDepartmentsAccepted(['d1', 'd2'], investigations, [review('d1', 'ACCEPTED')])).toBe(false);
    expect(
      allDepartmentsAccepted(['d1', 'd2'], investigations, [review('d1', 'ACCEPTED'), review('d2', 'ACCEPTED')])
    ).toBe(true);
  });

  it('is false for an empty roster', () => {
    expect(allDepartmentsAccepted([], [], [])).toBe(false);
  });
});

describe('expectedDepartmentIds', () => {
  it('is the lead plus involved departments, de-duplicated', () => {
    expect(expectedDepartmentIds({ departmentId: 'd1', notifiedDepartmentIds: ['d2', 'd1'] })).toEqual(['d1', 'd2']);
    expect(expectedDepartmentIds({ departmentId: undefined, notifiedDepartmentIds: [] })).toEqual([]);
  });
});
