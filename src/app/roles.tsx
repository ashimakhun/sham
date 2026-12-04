import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Modal, Pressable, ScrollView, SectionList, View } from 'react-native';

import { ActionMenu, MoreButton, type MenuAction } from '@/components/ContentMenu';
import { listGroupItemStyle, listRowStyle, PersonRow } from '@/components/ListGroup';
import { Button, EmptyState, ErrorText, styles } from '@/components/ui';
import type { TextId } from '@/i18n';
import { useI18n } from '@/i18n/context';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import { CODE_FONT } from '@/lib/recovery';
import { canManageRoles } from '@/lib/roles';
import { useStore } from '@/lib/store';
import { colors, formatDate } from '@/lib/theme';
import type { AccessRequest, ResetCode, Role, User, WorkspaceInvite } from '@/lib/types';
import { useAction } from '@/lib/useAction';
import { Text, TextInput } from '@/components/AppText';
import { font } from '@/lib/fonts';

// Catalog ids, not texts, so the titles follow the chosen language (ARU-113).
const SECTIONS: { role: Role; title: TextId }[] = [
  { role: 'teacher', title: 'roles.sectionTeacher' },
  { role: 'mentor', title: 'roles.sectionMentors' },
  { role: 'student', title: 'roles.sectionStudents' },
];

// ARU-114: request icons sit in 36 pt circles 8 pt apart; hit slop 4 makes each touch area 44×44 pt, and
// 4 + 4 = the 8 pt gap, so the two touch areas meet but never overlap.
const ICON_SIZE = 36;
const ICON_GAP = 8;
const ICON_HIT_SLOP = 4;
const DANGER_SOFT = colors.dangerSoft; // as the danger Button's background
const iconCircle = {
  width: ICON_SIZE,
  height: ICON_SIZE,
  borderRadius: ICON_SIZE / 2,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

type Row ={ kind: 'user'; user: User } | { kind: 'request'; request: AccessRequest };

/**
 * The teacher accepts or declines new accounts (ARU-43: Requests first, Declined last) and switches users between
 * student and mentor (ARU-13). set_access_status() and set_user_role() enforce every rule.
 */
export default function RolesScreen() {
  const {
    currentUser,
    users,
    courses,
    dataLoaded,
    loading,
    refresh,
    setUserRole,
    accessRequests,
    setAccessStatus,
    setAccountant,
    getWorkspaceInvite,
    memberUsernames,
    makeResetCode,
  } = useStore();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const { busy, error, run } = useAction();
  const isTeacher = canManageRoles(currentUser?.role);
  // ARU-146 AC 8: the workspace's name and invite code, read through a teacher-only function (AC 9).
  const [invite, setInvite] = useState<WorkspaceInvite | null>(null);
  // ARU-169 AC 4: the reset code just made, kept only while its sheet is open (gone after Done).
  const [reset, setReset] = useState<{ user: User; username: string; code: ResetCode } | null>(null);
  // ARU-230: the person whose ⋯ sheet is open, as they were when it opened (a refresh meanwhile doesn't change the
  // items; the database refuses a stale change or treats a repeat as a no-op).
  const [menuFor, setMenuFor] = useState<User | null>(null);
  useEffect(() => {
    if (!isTeacher) return;
    let live = true;
    getWorkspaceInvite()
      .then((w) => live && setInvite(w))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [isTeacher, getWorkspaceInvite]);

  // While the store is still loading, show a spinner rather than the denial.
  if (!dataLoaded) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!canManageRoles(currentUser?.role)) {
    return <EmptyState title={t('roles.onlyTeacher')} />;
  }

  const q = query.trim().toLowerCase();
  // ARU-178: the row shows "@username", so one leading "@" is ignored when matching the username (not the name).
  const uq = q.startsWith('@') ? q.slice(1) : q;
  // Requests and Declined come oldest first from access_requests(); the search filters them by name too.
  const requests = (status: AccessRequest['status']) =>
    accessRequests
      .filter((r) => r.status === status && r.name.toLowerCase().includes(q))
      .map((request): Row => ({ kind: 'request', request }));
  const sections = [
    { title: t('roles.sectionRequests'), data: requests('pending') },
    ...SECTIONS.map((s) => ({
      title: t(s.title),
      data: users
        // ARU-169 AC 1: the search matches the username too.
        .filter(
          (u) =>
            u.role === s.role &&
            (u.name.toLowerCase().includes(q) || (!!uq && !!memberUsernames[u.id]?.toLowerCase().includes(uq))),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((user): Row => ({ kind: 'user', user })),
    })),
    { title: t('roles.sectionDeclined'), data: requests('rejected') },
  ].filter((s) => s.data.length > 0); // a section with no rows is hidden

  // At once, without a confirmation (ARU-43 AC 6); a retry is a no-op in the database.
  function accept(r: AccessRequest) {
    run(() => setAccessStatus(r.id, 'approved'));
  }

  function decline(r: AccessRequest) {
    run(async () => {
      const ok = await confirmDestructive(
        t('roles.rejectTitle'),
        t('roles.rejectMessage', { name: r.name }),
        t('roles.reject'),
      );
      if (ok) await setAccessStatus(r.id, 'rejected');
    });
  }

  function makeMentor(user: User) {
    run(async () => {
      const ok = await confirmDestructive(
        t('roles.makeMentor'),
        t('roles.makeMentorMessage', { name: user.name }),
        t('roles.makeMentor'),
      );
      if (ok) await setUserRole(user.id, 'mentor');
    });
  }

  function makeStudent(user: User) {
    run(async () => {
      // Friendly early refusal from the loaded courses; the database is the authority if this list is stale.
      const owned = courses
        .filter((c) => c.createdById === user.id)
        .map((c) => c.title)
        .sort((a, b) => a.localeCompare(b));
      if (owned.length) {
        throw new Error(t('roles.ownsCourses', { name: user.name, count: owned.length, titles: owned.join(', ') }));
      }
      const ok = await confirmDestructive(
        t('roles.makeStudent'),
        t('roles.makeStudentMessage', { name: user.name }),
        t('roles.makeStudent'),
      );
      if (ok) await setUserRole(user.id, 'student');
    });
  }

  // ARU-169 AC 3–5: a one-time reset code for an accepted student or mentor. make_reset_code() enforces every rule.
  function resetPassword(user: User) {
    run(async () => {
      const username = memberUsernames[user.id];
      // Edge case: without a username a code would be useless; the server refuses it with the same text.
      if (!username) throw new Error(t('db.reset_code_no_username', { name: user.name }));
      const ok = await confirmAction(
        t('roles.resetTitle'),
        t('roles.resetMessage', { name: user.name }),
        t('roles.resetConfirm'),
      );
      if (!ok) return;
      const code = await makeResetCode(user.id);
      setReset({ user, username, code });
    });
  }

  // ARU-230 AC 5 / AC 6: the ⋯ sheet's items for a student or a mentor, in this order (Cancel is added by the sheet).
  function menuActions(user: User): MenuAction[] {
    const reset: MenuAction = { key: 'reset-password', label: t('roles.resetPassword'), onPress: () => resetPassword(user) };
    if (user.role === 'student') {
      return [{ key: 'make-mentor', label: t('roles.makeMentor'), onPress: () => makeMentor(user) }, reset];
    }
    if (user.role === 'mentor') {
      // AC 10: at once, without a confirmation, as the switch did (ARU-65); set_accountant() checks it.
      const on = !!user.isAccountant;
      return [
        { key: 'make-student', label: t('roles.makeStudent'), onPress: () => makeStudent(user) },
        on
          ? { key: 'accountant-off', label: t('roles.accountantOff'), onPress: () => run(() => setAccountant(user.id, false)) }
          : { key: 'accountant-on', label: t('roles.accountantOn'), onPress: () => run(() => setAccountant(user.id, true)) },
        reset,
      ];
    }
    return [];
  }

  return (
    <>
      <SectionList
        style={styles.screen}
        // ARU-230 AC 1: no gap between rows (a section is one block); the spacing sits on the section headers.
        contentContainerStyle={{ padding: 16 }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        sections={sections}
        initialNumToRender={30}
        refreshing={loading}
        onRefresh={() => refresh().catch(() => {})}
        keyExtractor={(row) => (row.kind === 'user' ? row.user.id : `request-${row.request.id}`)}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {invite && <WorkspaceCard invite={invite} />}
            <TextInput
              accessibilityLabel={t('roles.searchLabel')}
              placeholder={t('roles.searchPlaceholder')}
              placeholderTextColor={colors.muted}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              clearButtonMode="while-editing"
              style={styles.input}
            />
            <ErrorText error={error} />
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[styles.label, { marginTop: 20, marginBottom: 8 }]}>{section.title.toUpperCase()}</Text>
        )}
        renderItem={({ item: row, index, section }) => {
          const count = section.data.length;
          if (row.kind === 'request') {
            const r = row.request;
            // ARU-230 AC 14: the same block-and-divider style; content and actions as before (ARU-114).
            return (
              <View testID={`request-${r.id}`} style={[listGroupItemStyle(index, count), listRowStyle, { paddingRight: 12 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.body} numberOfLines={2}>
                    {r.name}
                  </Text>
                  {/* ARU-164 AC 11: the username, never an email; no line for an older account without one. */}
                  {r.username ? (
                    <Text style={styles.muted} numberOfLines={1}>
                      {`@${r.username}`}
                    </Text>
                  ) : null}
                  <Text style={styles.muted}>{t('roles.signedUp', { date: formatDate(r.createdAt) })}</Text>
                  {r.status === 'rejected' && (
                    <View style={[styles.badge, { backgroundColor: DANGER_SOFT, alignSelf: 'flex-start' }]}>
                      <Text style={[styles.badgeText, { color: colors.danger }]}>{t('roles.declinedBadge')}</Text>
                    </View>
                  )}
                </View>
                {/* ARU-114: icons instead of text buttons; disabled for every row while any action runs. */}
                {r.status === 'pending' ? (
                  <View style={{ flexDirection: 'row', gap: ICON_GAP }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('roles.acceptLabel', { name: r.name })}
                      accessibilityState={{ disabled: busy }}
                      disabled={busy}
                      hitSlop={ICON_HIT_SLOP}
                      testID={`accept-request-${r.id}`}
                      style={[iconCircle, { backgroundColor: colors.successSoft, opacity: busy ? 0.4 : 1 }]}
                      onPress={() => accept(r)}>
                      <Ionicons name="checkmark" size={20} color={colors.success} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('roles.rejectLabel', { name: r.name })}
                      accessibilityState={{ disabled: busy }}
                      disabled={busy}
                      hitSlop={ICON_HIT_SLOP}
                      testID={`reject-request-${r.id}`}
                      style={[iconCircle, { backgroundColor: DANGER_SOFT, opacity: busy ? 0.4 : 1 }]}
                      onPress={() => decline(r)}>
                      <Ionicons name="close" size={20} color={colors.danger} />
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('roles.acceptLabel', { name: r.name })}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    hitSlop={6}
                    testID={`accept-request-${r.id}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      minHeight: 32,
                      paddingHorizontal: 12,
                      borderRadius: 16,
                      backgroundColor: colors.successSoft,
                      opacity: busy ? 0.4 : 1,
                    }}
                    onPress={() => accept(r)}>
                    <Ionicons name="checkmark" size={16} color={colors.success} />
                    <Text style={{ color: colors.success, fontSize: 14, ...font(500) }}>{t('roles.accept')}</Text>
                  </Pressable>
                )}
              </View>
            );
          }
          const item = row.user;
          const username = memberUsernames[item.id];
          const accountant = item.role === 'mentor' && !!item.isAccountant;
          // ARU-230 AC 2–4: no role badge (the section gives the role). Second line: @username, and for a mentor with
          // Accountant on " · Accountant" in the theme colour (alone when there is no username). A long @username is
          // cut on its own; the Accountant mark is never cut (it moves to the next line instead).
          const secondLine =
            username || accountant ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline' }}>
                {username ? (
                  <Text style={[styles.muted, { flexShrink: 1 }]} numberOfLines={1} testID={`username-${item.id}`}>
                    {`@${username}`}
                  </Text>
                ) : null}
                {accountant ? (
                  <Text style={[styles.muted, { color: colors.primary }]} testID={`accountant-mark-${item.id}`}>
                    {username ? ` · ${t('roles.accountant')}` : t('roles.accountant')}
                  </Text>
                ) : null}
              </View>
            ) : null;
          return (
            <PersonRow
              index={index}
              count={count}
              testID={`user-${item.id}`}
              name={item.name}
              role={item.role}
              secondLine={secondLine}
              // AC 15: read as one: name, @username and, if on, Accountant.
              accessibilityLabel={[item.name, username ? `@${username}` : null, accountant ? t('roles.accountant') : null]
                .filter(Boolean)
                .join(', ')}
              // AC 4: the teacher's row has no action (nothing in the app makes anyone a teacher).
              trailing={
                item.role === 'teacher' ? null : (
                  <MoreButton
                    testID={`user-menu-${item.id}`}
                    accessibilityLabel={t('roles.moreActionsLabel', { name: item.name })}
                    disabled={busy}
                    onPress={() => setMenuFor(item)}
                  />
                )
              }
            />
          );
        }}
        ListEmptyComponent={
          q ? (
            <EmptyState title={t('roles.noMatch', { query: query.trim() })} />
          ) : (
            <EmptyState title={t('roles.empty')} />
          )
        }
      />
      {/* ARU-230 AC 5–11: the person's actions. An item closes the sheet first, then runs (so its confirmation isn't
          a second modal over the sheet). */}
      <ActionMenu
        visible={!!menuFor}
        title={menuFor?.name}
        subtitle={menuFor && memberUsernames[menuFor.id] ? `@${memberUsernames[menuFor.id]}` : undefined}
        actions={menuFor ? menuActions(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
      {reset && (
        <ResetCodeSheet
          name={reset.user.name}
          username={reset.username}
          code={reset.code}
          onDone={() => setReset(null)}
        />
      )}
    </>
  );
}

/**
 * ARU-169 AC 4: the reset code just made, shown once: name, @username, the code (monospaced, selectable), Copy with a
 * short "Copied", until when it works (server time, shown in local time and the chosen language) and Done. Closing
 * it in any way forgets the code.
 */
function ResetCodeSheet({
  name,
  username,
  code,
  onDone,
}: {
  name: string;
  username: string;
  code: ResetCode;
  onDone: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    try {
      await Clipboard.setStringAsync(code.code);
    } catch {
      return; // the clipboard isn't available: no "Copied"
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onDone}>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { gap: 16 }]} testID="reset-code-sheet">
        <Text style={styles.h1} accessibilityRole="header">
          {t('roles.resetCodeTitle')}
        </Text>
        <View style={{ gap: 2 }}>
          <Text style={styles.body}>{name}</Text>
          <Text style={styles.muted}>{`@${username}`}</Text>
        </View>
        <View style={[styles.card, { gap: 8 }]}>
          <Text
            selectable
            testID="reset-code"
            accessibilityLabel={`${t('roles.resetCodeTitle')}: ${code.code}`}
            style={{ fontFamily: CODE_FONT, fontSize: 22, letterSpacing: 1, color: colors.text, textAlign: 'center' }}>
            {code.code}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('roles.resetCopyLabel')}
              hitSlop={6}
              onPress={copy}
              testID="reset-copy"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                minHeight: 32,
                paddingHorizontal: 12,
                borderRadius: 16,
                backgroundColor: colors.primarySoft,
              }}>
              <Ionicons name="copy-outline" size={16} color={colors.primary} />
              <Text style={{ color: colors.primary, fontSize: 14, ...font(500) }}>{t('roles.copy')}</Text>
            </Pressable>
            {copied && (
              <Text style={{ color: colors.success, fontSize: 14 }} accessibilityLiveRegion="polite" testID="reset-copied">
                {t('roles.copied')}
              </Text>
            )}
          </View>
        </View>
        <Text style={styles.body}>
          {t('roles.resetCodeText', { name, until: formatDateTime(code.expiresAt) })}
        </Text>
        <Button title={t('roles.resetDone')} onPress={onDone} />
      </ScrollView>
    </Modal>
  );
}

/** One icon + label row of the invite Copy button (ARU-183). When not shown it keeps its width but no height. */
function CopyLabel({
  icon,
  label,
  shown,
  testID,
}: {
  icon: 'copy-outline' | 'checkmark';
  label: string;
  shown: boolean;
  testID: string;
}) {
  return (
    <View
      testID={shown ? testID : undefined}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      style={[
        { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
        !shown && { height: 0, opacity: 0, overflow: 'hidden' },
      ]}>
      <Ionicons name={icon} size={16} color={colors.primary} />
      <Text style={{ color: colors.primary, fontSize: 14, ...font(500) }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** ARU-146 AC 8: the teacher's workspace and its invite code, with Copy that briefly turns into "Copied" (ARU-183). */
function WorkspaceCard({ invite }: { invite: WorkspaceInvite }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    try {
      await Clipboard.setStringAsync(invite.code);
    } catch {
      return; // the clipboard isn't available (e.g. a browser that refuses): no "Copied"
    }
    setCopied(true);
    // ARU-183 AC 7: the app is iPhone-only, so announce for VoiceOver (accessibilityLiveRegion is Android-only).
    AccessibilityInfo.announceForAccessibility(t('roles.copied'));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }

  return (
    <View style={[styles.card, { marginBottom: 4 }]} testID="workspace-card">
      <Text style={styles.label}>{t('roles.workspace').toUpperCase()}</Text>
      <Text style={styles.title} numberOfLines={2}>
        {invite.name}
      </Text>
      <Text style={[styles.label, { marginTop: 4 }]}>{t('roles.inviteCode').toUpperCase()}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {/* ARU-183 AC 4: one line always; with a large text size the code shrinks rather than wraps. */}
        <Text
          style={[styles.title, { flex: 1, letterSpacing: 2 }]}
          selectable
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
          testID="invite-code">
          {invite.code}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('roles.copyLabel')}
          hitSlop={6}
          onPress={copy}
          testID="invite-copy"
          style={{
            flexShrink: 0,
            justifyContent: 'center',
            minHeight: 32,
            paddingHorizontal: 12,
            borderRadius: 16,
            backgroundColor: colors.primarySoft,
          }}>
          {/* ARU-183 AC 1 / AC 3: both labels are always laid out in one column, so the button is as wide as
              the longer one in the current language and never changes size; the inactive one has no height,
              is invisible and is hidden from VoiceOver. */}
          <View>
            <CopyLabel icon="copy-outline" label={t('roles.copy')} shown={!copied} testID="invite-copy-label" />
            <CopyLabel icon="checkmark" label={t('roles.copied')} shown={copied} testID="invite-copy-done" />
          </View>
        </Pressable>
      </View>
    </View>
  );
}
