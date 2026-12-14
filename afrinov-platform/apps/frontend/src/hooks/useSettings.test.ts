// What the Settings page refuses before saving: the server's own checks, so a
// value the server accepts is never blocked here (cubic, PR #234).
import { describe, expect, it } from 'vitest';
import { validateSetting, type SettingValue } from './useSettings';

const def = (key: string, type: SettingValue['type']): SettingValue => ({
  key, type, value: null, category: 'projects', description: '', isEditable: true, enumOptions: null, updatedAt: '', updatedById: null,
});

describe('validating a setting before it is saved', () => {
  it('takes an overtime rate of 1.5, as the server does, and keeps it within 1 to 5', () => {
    expect(validateSetting(def('projects.weekdayOvertimeRate', 'number'), 1.5)).toBeNull();
    expect(validateSetting(def('projects.sundayRate', 'number'), 2)).toBeNull();
    expect(validateSetting(def('projects.saturdayRate', 'number'), 6)).toBe('Must be between 1 and 5.');
    expect(validateSetting(def('projects.publicHolidayRate', 'number'), 0.5)).toBe('Must be between 1 and 5.');
  });

  it('keeps the working day and the overtime limits within the server\'s ranges', () => {
    expect(validateSetting(def('projects.hoursPerDay', 'number'), 0)).toBe('Must be between 1 and 24.');
    expect(validateSetting(def('projects.hoursPerDay', 'number'), 7.5)).toBeNull();
    expect(validateSetting(def('projects.dailyOvertimeLimit', 'number'), 3)).toBeNull();
    expect(validateSetting(def('projects.weeklyOvertimeLimit', 'number'), 169)).toBe('Must be between 0 and 168.');
  });

  it('checks the clock settings as HH:MM within their windows', () => {
    expect(validateSetting(def('projects.ordinaryDayStart', 'string'), '07:00')).toBeNull();
    expect(validateSetting(def('projects.ordinaryDayStart', 'string'), '13:00')).toBe('Must be from 04:00 to 12:00.');
    expect(validateSetting(def('projects.overtimeUntil', 'string'), '24:00')).toBeNull();
    expect(validateSetting(def('projects.overtimeFrom', 'string'), '5pm')).toBe('Must be a time as HH:MM, such as 17:00.');
    expect(validateSetting(def('projects.overtimeFrom', 'string'), '17:75')).toBe('Must be a time as HH:MM, such as 17:00.');
  });

  it('checks lunch: when it starts, and minutes from 0 to 120', () => {
    expect(validateSetting(def('projects.lunchFrom', 'string'), '12:30')).toBeNull();
    expect(validateSetting(def('projects.lunchFrom', 'string'), '09:00')).toBe('Must be from 10:00 to 15:00.');
    expect(validateSetting(def('projects.jobCardCutOff', 'string'), '24:00')).toBeNull();
    expect(validateSetting(def('projects.jobCardCutOff', 'string'), '05:00')).toBe('Must be from 06:00 to 24:00.');
    expect(validateSetting(def('projects.lunchMinutes', 'number'), 0)).toBeNull();
    expect(validateSetting(def('projects.lunchMinutes', 'number'), 30)).toBeNull();
    expect(validateSetting(def('projects.lunchMinutes', 'number'), 121)).toBe('Must be between 0 and 120.');
    expect(validateSetting(def('projects.lunchMinutes', 'number'), 30.5)).toBe('Must be a whole number.');
  });

  it('still asks for whole numbers elsewhere', () => {
    expect(validateSetting(def('inventory.toolOverdueDays', 'number'), 1.5)).toBe('Must be a whole number.');
  });

  it('lets a long list of public holidays through, as the server allows 10 000 characters', () => {
    const list = Array.from({ length: 40 }, (_, i) => `2027-01-${String((i % 28) + 1).padStart(2, '0')} A public holiday`).join('\n');
    expect(list.length).toBeGreaterThan(500);
    expect(validateSetting(def('projects.publicHolidays', 'string'), list)).toBeNull();
  });
});
