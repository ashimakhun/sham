import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { AccessGate } from '@/components/AccessGate';
import { NotificationTaps } from '@/components/NotificationTaps';
import { LanguageProvider, useI18n } from '@/i18n/LanguageProvider';
import { font, INTER_FONTS } from '@/lib/fonts';
import { showPushesInForeground } from '@/lib/push';
import { StoreProvider } from '@/lib/store';
import { colors } from '@/lib/theme';

// ARU-119 AC 5: keep the splash screen up until the fonts are ready, so text never flashes in the system font.
SplashScreen.preventAutoHideAsync().catch(() => {});
// ARU-166 AC 12: a push that arrives while Sham is open still shows as a banner (installed builds only).
showPushesInForeground();

export default function RootLayout() {
  // The Inter faces ship with the app (no download); they load from the bundle at start.
  const [fontsLoaded, fontError] = useFonts(INTER_FONTS);
  const ready = fontsLoaded || !!fontError;
  useEffect(() => {
    // AC 6: if they can't load, open anyway; text then uses the system font, with no error shown.
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;

  return (
    <StoreProvider>
      {/* ARU-108: the app's language (account choice, else the phone's); every screen below reads it. */}
      <LanguageProvider>
        <AppStack />
      </LanguageProvider>
    </StoreProvider>
  );
}

function AppStack() {
  const { t } = useI18n();
  return (
    <>
      <StatusBar style="dark" />
      {/* ARU-198: a tap on a notification opens its screen. Outside the gate, so a gated account's tap is dropped. */}
      <NotificationTaps />
      {/* ARU-43: accounts waiting for (or declined) approval see only the waiting / declined screen. */}
      <AccessGate>
        <Stack
          screenOptions={{
            headerTintColor: colors.primary,
            headerBackButtonDisplayMode: 'minimal',
            // Solid header on iOS so screen content starts below it instead of underneath.
            headerTransparent: false,
            headerTitleStyle: { color: colors.text, ...font(600) },
            contentStyle: { backgroundColor: colors.bg },
          }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="homework/new" options={{ title: t('homework.addTitle'), presentation: 'modal' }} />
          <Stack.Screen name="homework/[id]" options={{ title: t('homework.detailTitle') }} />
          <Stack.Screen name="homework/photos" options={{ title: t('homework.photosByCourseTitle'), presentation: 'modal' }} />
          <Stack.Screen name="courses/new" options={{ title: t('courses.newTitle'), presentation: 'modal' }} />
          <Stack.Screen name="courses/[id]" options={{ title: t('courses.detailTitle') }} />
          <Stack.Screen name="courses/[id]/chat" options={{ title: t('chat.title') }} />
          <Stack.Screen name="courses/[id]/edit" options={{ title: t('courses.editTitle'), presentation: 'modal' }} />
          <Stack.Screen name="courses/[id]/owner" options={{ title: t('courses.changeOwner'), presentation: 'modal' }} />
          <Stack.Screen name="courses/[id]/feedback" options={{ title: t('feedback.title'), presentation: 'modal' }} />
          <Stack.Screen name="courses/[id]/members" options={{ title: t('listeners.title') }} />
          {/* ARU-161: the old Pay address only redirects to the course; no payment wording in its header. */}
          <Stack.Screen name="courses/[id]/pay" options={{ title: t('courses.detailTitle') }} />
          <Stack.Screen name="courses/[id]/listeners" options={{ title: t('listeners.addTitle'), presentation: 'modal' }} />
          <Stack.Screen
            name="courses/[id]/meetings/new"
            options={{ title: t('meetings.scheduleTitle'), presentation: 'modal' }}
          />
          <Stack.Screen
            name="courses/[id]/meetings/[meetingId]"
            options={{ title: t('meetings.editTitle'), presentation: 'modal' }}
          />
          <Stack.Screen name="courses/[id]/meetings/[meetingId]/notes" options={{ title: t('notes.title') }} />
          <Stack.Screen
            name="courses/[id]/meetings/[meetingId]/assign-homework"
            options={{ title: t('meetings.assignHomework'), presentation: 'modal' }}
          />
          <Stack.Screen name="materials/new" options={{ title: t('materials.newTitle'), presentation: 'modal' }} />
          <Stack.Screen name="materials/[id]" options={{ title: t('materials.detailTitle') }} />
          <Stack.Screen name="materials/files/new" options={{ title: t('files.uploadTitle'), presentation: 'modal' }} />
          <Stack.Screen name="materials/files/[id]" options={{ title: t('files.detailTitle') }} />
          <Stack.Screen name="materials/files/[id]/edit" options={{ title: t('files.editTitle'), presentation: 'modal' }} />
          <Stack.Screen name="roles" options={{ title: t('profile.manageRoles') }} />
          {/* ARU-158: report a piece of content (modal), and the teacher's Reports list. */}
          <Stack.Screen name="report" options={{ title: t('report.title'), presentation: 'modal' }} />
          <Stack.Screen name="reports" options={{ title: t('reports.title') }} />
          {/* ARU-162: the people I've blocked. */}
          <Stack.Screen name="blocked" options={{ title: t('block.profileRow') }} />
          <Stack.Screen name="delete-account" options={{ title: t('common.deleteAccount') }} />
          <Stack.Screen name="delete-workspace" options={{ title: t('deleteWorkspace.title') }} />
          <Stack.Screen name="accountant/courses" options={{ title: t('accountant.selectTitle') }} />
          <Stack.Screen name="accountant/[id]" options={{ title: t('accountant.paymentsTitle') }} />
          <Stack.Screen name="general-chat" options={{ title: t('chat.generalTitle') }} />
          {/* A pushed page (not a modal), so iOS swipe-back and Android back return to Profile. */}
          <Stack.Screen name="notifications" options={{ title: t('notifications.title') }} />
          <Stack.Screen name="change-password" options={{ title: t('changePassword.title'), presentation: 'modal' }} />
          {/* ARU-165: Forgot password with a recovery code (signed out), and Profile → Recovery code. The old
              reset-password route only redirects (AC 13). */}
          <Stack.Screen name="forgot-password" options={{ title: t('forgot.title') }} />
          <Stack.Screen name="recovery-code" options={{ title: t('recovery.newTitle'), presentation: 'modal' }} />
          <Stack.Screen name="reset-password" options={{ headerShown: false }} />
          <Stack.Screen name="disciplines/new" options={{ title: t('disciplines.newTitle'), presentation: 'modal' }} />
          <Stack.Screen name="disciplines/[id]" options={{ title: t('disciplines.detailTitle') }} />
        </Stack>
      </AccessGate>
    </>
  );
}
