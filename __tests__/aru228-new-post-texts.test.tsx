// ARU-228: Materials → Blog. The button above the list and the form title read "New post" / "Новый пост", and the
// form's button reads "Publish" / "Опубликовать" ("Publishing…" while sending). Catalog values only: same keys, same
// behaviour, same roles. No database change.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';

import MaterialsScreen from '@/app/(tabs)/materials';
import NewMaterialScreen from '@/app/materials/new';
import { I18nContext, make } from '@/i18n/context';
import en from '@/i18n/en.json';
import { translate, type Language } from '@/i18n/index';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';

import { fakeStore } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const TEXT = {
  en: { button: '+ New post', title: 'New post', publish: 'Publish', sending: 'Publishing…' },
  ru: { button: '+ Новый пост', title: 'Новый пост', publish: 'Опубликовать', sending: 'Публикация…' },
} as const;
const OLD = {
  en: ['+ Share material', 'New material', 'Share with class', 'Sharing…'],
  ru: ['+ Поделиться материалом', 'Новый материал', 'Опубликовать для группы'],
} as const;
const LANGS: Language[] = ['en', 'ru'];

const show = (lang: Language, ui: ReactElement) => render(<I18nContext.Provider value={make(lang)}>{ui}</I18nContext.Provider>);
const button = (name: string) => screen.queryByRole('button', { name });

beforeEach(() => jest.clearAllMocks());

describe('AC 1–3: the Blog button', () => {
  it.each(LANGS.flatMap((lang) => (['T', 'M'] as const).map((who) => [lang, who] as const)))(
    '%s, %s: reads the new text and opens the same form',
    async (lang, who) => {
      setStore(fakeStore(who));
      await show(lang, <MaterialsScreen />);
      for (const old of OLD[lang]) expect(button(old)).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: TEXT[lang].button }));
      expect(router.push).toHaveBeenCalledWith('/materials/new');
    },
  );

  it.each(LANGS)('%s: a student has no button', async (lang) => {
    setStore(fakeStore('S1'));
    await show(lang, <MaterialsScreen />);
    expect(button(TEXT[lang].button)).toBeNull();
    for (const old of OLD[lang]) expect(button(old)).toBeNull();
  });

  it.each(LANGS)('%s: Knowledge base shows the unchanged upload button, not the Blog button (AC 6)', async (lang) => {
    setStore(fakeStore('T'));
    await show(lang, <MaterialsScreen />);
    await fireEvent.press(screen.getByRole('tab', { name: translate(lang, 'materials.sectionKb') }));
    expect(button(TEXT[lang].button)).toBeNull();
    expect(button(lang === 'en' ? '+ Upload PDF' : '+ Загрузить PDF')).toBeTruthy();
  });
});

describe('AC 4: the form title', () => {
  it.each(LANGS)('%s', (lang) => {
    expect(translate(lang, 'materials.newTitle')).toBe(TEXT[lang].title);
  });
});

describe('AC 5: the publish button', () => {
  it.each(LANGS)('%s: disabled while empty, then publishes once and closes', async (lang) => {
    let finish: () => void = () => {};
    const addMaterial = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    setStore(fakeStore('M', { addMaterial }));
    await show(lang, <NewMaterialScreen />);
    for (const old of OLD[lang]) expect(button(old)).toBeNull();
    expect(screen.getByRole('button', { name: TEXT[lang].publish })).toBeDisabled();

    await fireEvent.changeText(screen.getByPlaceholderText(translate(lang, 'materials.titlePlaceholder')), 'Lesson 3');
    await fireEvent.changeText(screen.getByLabelText(translate(lang, 'materials.contentLabel')), 'Decimals');
    void fireEvent.press(screen.getByRole('button', { name: TEXT[lang].publish }));

    expect(await screen.findByRole('button', { name: TEXT[lang].sending })).toBeDisabled();
    finish();
    expect(await screen.findByRole('button', { name: TEXT[lang].publish })).toBeTruthy();
    expect(addMaterial).toHaveBeenCalledTimes(1);
    expect(addMaterial).toHaveBeenCalledWith({ title: 'Lesson 3', body: 'Decimals', link: '' });
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

describe('AC 6 and the catalog', () => {
  it('the notification switch, the upload button and the meeting notes button keep their texts', () => {
    expect(translate('en', 'notifications.switch.new_material')).toBe('New materials');
    expect(translate('ru', 'notifications.switch.new_material')).toBe('Новые материалы');
    expect(translate('en', 'materials.uploadPdfButton')).toBe('+ Upload PDF');
    expect(translate('ru', 'materials.uploadPdfButton')).toBe('+ Загрузить PDF');
    expect(translate('en', 'notes.publish')).toBe('Publish');
    expect(translate('ru', 'notes.publish')).toBe('Опубликовать');
  });

  it('no catalog text is one of the old four, and the three catalogs keep the same keys', () => {
    for (const old of OLD.en) expect(Object.values(en)).not.toContain(old);
    for (const old of OLD.ru) expect(Object.values(ru)).not.toContain(old);
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
    for (const key of ['materials.newTitle', 'materials.shareButton', 'materials.sharing', 'materials.shareWithClass']) {
      expect(Object.keys(notes)).toContain(key);
    }
  });
});
