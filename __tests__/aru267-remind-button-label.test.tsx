// ARU-267: the reminder button on the Homework sent screen reads just «Напомнить» / "Remind", so it fits on one line.
// Screen behaviour (who sees the button, the confirm dialog with the number) is covered by the ARU-193 / ARU-224 tests.
import { translate } from '@/i18n';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';

describe('ARU-267: short reminder button label', () => {
  it('AC 1: Russian label is «Напомнить», with no number', () => {
    expect(translate('ru', 'homeworkSent.remindAll')).toBe('Напомнить');
    expect(ru['homeworkSent.remindAll']).not.toMatch(/\{n\}|\d/);
  });

  it('AC 2: English label is "Remind", with no number', () => {
    expect(translate('en', 'homeworkSent.remindAll')).toBe('Remind');
    expect(en['homeworkSent.remindAll']).not.toMatch(/\{n\}|\d/);
  });

  it('AC 3: the sending label is unchanged', () => {
    expect(translate('ru', 'homeworkSent.sending')).toBe('Отправка…');
    expect(translate('en', 'homeworkSent.sending')).toBe('Sending…');
  });

  it('AC 4: the header count and the confirm dialog keep their numbers', () => {
    expect(translate('ru', 'homeworkSent.didntSend', { n: 4 })).toMatch(/\(4\)$/);
    expect(translate('en', 'homeworkSent.confirmTitle', { count: 4 })).toBe('Send a reminder to 4 listeners?');
  });
});
