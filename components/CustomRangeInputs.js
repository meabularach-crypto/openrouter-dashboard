'use client';

import { rangeStatus } from '../lib/customRange';

// Start / end date pickers shown next to a lookback control while "Custom range" is selected.
// Native <input type="date"> so the user can pick dates from a calendar; color-scheme: dark
// makes the calendar popup and icon dark-mode friendly.
const inputStyle = {
  colorScheme: 'dark',
  background: '#1e293b',
  color: '#e2e8f0',
  border: '1px solid #475569',
  borderRadius: 4,
  padding: '3px 6px',
  fontSize: 13,
};

export default function CustomRangeInputs({ range, onChange, min, max, idPrefix = 'custom-range' }) {
  const status = rangeStatus(range);
  const set = (field) => (e) => onChange({ ...range, [field]: e.target.value });
  return (
    <span data-testid={`${idPrefix}-inputs`} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Start date:&nbsp;
        <input type="date" data-testid={`${idPrefix}-start`} value={range.start || ''} min={min || undefined} max={max || undefined}
          onChange={set('start')} style={inputStyle} />
      </label>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>End date:&nbsp;
        <input type="date" data-testid={`${idPrefix}-end`} value={range.end || ''} min={min || undefined} max={max || undefined}
          onChange={set('end')} style={inputStyle} />
      </label>
      {status === 'invalid' && (
        <span data-testid={`${idPrefix}-error`} style={{ color: '#fca5a5', fontSize: 13 }}>Start date is after end date.</span>
      )}
    </span>
  );
}
