import { useState } from 'react';
import { Check } from 'lucide-react';
import { currentDeskTheme, deskThemes, setDeskTheme } from './deskThemes';
import { t } from './i18n';
import './desk-themes.css';

export function DeskThemePicker() {
  const [selected, setSelected] = useState(currentDeskTheme);
  return (
    <fieldset className="settings-theme">
      <legend>{t('页面配色', 'Color theme')}</legend>
      {deskThemes.map(({ id, zh, en }) => (
        <label key={id} title={id === 'pine' ? t('默认配色', 'Default theme') : undefined}>
          <input type="radio" name="desk-theme" value={id} checked={selected === id}
            onChange={() => {
              setDeskTheme(id);
              setSelected(id);
            }} />
          <span className="theme-swatch" data-tone={id} aria-hidden="true">
            {selected === id && <Check size={17} strokeWidth={2.5} />}
          </span>
          {t(zh, en)}
        </label>
      ))}
    </fieldset>
  );
}
