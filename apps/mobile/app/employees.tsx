import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } from '../../../packages/core/src/security';
import type { DefaultRoleName, PermissionKey } from '../../../packages/core/src/types';
import { SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import {
  EmptyState,
  ErrorSummary,
  FilterChip,
  PosCard,
  PosInput,
  SheetModal,
  StatusBadge,
} from '../src/components/PosPrimitives';
import { useApp } from '../src/context/AppContext';

const ROLES: readonly DefaultRoleName[] = [
  'owner',
  'administrator',
  'manager',
  'cashier',
  'accountant',
  'inventory_manager',
  'waiter',
];

export default function EmployeesScreen(): React.ReactElement {
  const { repo, colors, themeMode, tr, bumpVersion } = useApp();
  const users = repo.listUsers();
  const actorId = users[0]?.id ?? '';

  // Add Employee sheet
  const [addOpen, setAddOpen] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empUsername, setEmpUsername] = useState('');
  const [empPin, setEmpPin] = useState('');
  const [empRole, setEmpRole] = useState<DefaultRoleName>('cashier');
  const [addErrors, setAddErrors] = useState<string[]>([]);

  // Reset PIN sheet
  const [pinTargetId, setPinTargetId] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');
  const [pinErrors, setPinErrors] = useState<string[]>([]);

  // Permissions matrix sheet
  const [permTargetId, setPermTargetId] = useState<string | null>(null);
  const [permRole, setPermRole] = useState<DefaultRoleName>('cashier');
  const [selectedPerms, setSelectedPerms] = useState<PermissionKey[]>([]);
  const [permErrors, setPermErrors] = useState<string[]>([]);

  const handleAddEmployee = (): void => {
    const errs: string[] = [];
    if (!empName.trim()) errs.push('Name is required.');
    if (!empUsername.trim()) errs.push('Username is required.');
    if (!/^\d{4,8}$/.test(empPin.trim())) errs.push('PIN must be 4 to 8 digits.');
    if (errs.length > 0) {
      setAddErrors(errs);
      return;
    }
    try {
      repo.createUser({
        actorId,
        name: empName.trim(),
        username: empUsername.trim(),
        pin: empPin.trim(),
        role: empRole,
      });
      setEmpName('');
      setEmpUsername('');
      setEmpPin('');
      setEmpRole('cashier');
      setAddErrors([]);
      setAddOpen(false);
      bumpVersion();
    } catch (e) {
      setAddErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const handleResetPin = (): void => {
    if (!pinTargetId) return;
    if (!/^\d{4,8}$/.test(newPin.trim())) {
      setPinErrors(['New PIN must be 4 to 8 digits.']);
      return;
    }
    try {
      repo.resetUserPin({ actorId, userId: pinTargetId, newPin: newPin.trim() });
      setPinTargetId(null);
      setNewPin('');
      setPinErrors([]);
      bumpVersion();
    } catch (e) {
      setPinErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const openPermissionsSheet = (userId: string): void => {
    const target = users.find((u) => u.id === userId);
    if (!target) return;
    setPermTargetId(target.id);
    setPermRole(target.role);
    setSelectedPerms([...target.permissions]);
    setPermErrors([]);
  };

  const togglePermission = (perm: PermissionKey): void => {
    setSelectedPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleSavePermissions = (): void => {
    if (!permTargetId) return;
    try {
      repo.updateUserRoleAndPermissions({
        actorId,
        userId: permTargetId,
        role: permRole,
        permissions: selectedPerms,
      });
      setPermTargetId(null);
      setPermErrors([]);
      bumpVersion();
    } catch (e) {
      setPermErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const pinTarget = users.find((u) => u.id === pinTargetId) ?? null;
  const permTarget = users.find((u) => u.id === permTargetId) ?? null;

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.maxWidthWrap}>
          <PosButton
            label={tr('emp.addEmployee')}
            onPress={() => {
              setAddErrors([]);
              setAddOpen(true);
            }}
            theme={themeMode}
          />

          {users.length === 0 ? (
            <EmptyState message={tr('emp.noEmployees')} colors={colors} />
          ) : (
            users.map((u) => {
              const tone =
                u.status === 'active'
                  ? 'success'
                  : u.status === 'locked'
                    ? 'danger'
                    : 'neutral';
              return (
                <PosCard key={u.id} colors={colors}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex1}>
                      <Text style={[styles.title, { color: colors.textPrimary }]}>{u.name}</Text>
                      <Text style={[styles.meta, { color: colors.textSecondary }]}>
                        @{u.username} · {u.role} · {u.permissions.length} perms
                      </Text>
                    </View>
                    <StatusBadge label={u.status} tone={tone} colors={colors} />
                  </View>

                  <View style={styles.wrapRow}>
                    <PosButton
                      label={tr('emp.permissions')}
                      variant="secondary"
                      onPress={() => openPermissionsSheet(u.id)}
                      theme={themeMode}
                    />
                    <PosButton
                      label={tr('emp.resetPin')}
                      variant="secondary"
                      onPress={() => {
                        setPinTargetId(u.id);
                        setNewPin('');
                        setPinErrors([]);
                      }}
                      theme={themeMode}
                    />
                    {u.status === 'locked' ? (
                      <PosButton
                        label={tr('emp.unlock')}
                        onPress={() => {
                          repo.unlockUser(actorId, u.id);
                          bumpVersion();
                        }}
                        theme={themeMode}
                      />
                    ) : null}
                    <PosButton
                      label={u.status === 'inactive' ? tr('emp.activate') : tr('emp.deactivate')}
                      variant={u.status === 'inactive' ? 'primary' : 'danger'}
                      onPress={() => {
                        try {
                          repo.setUserStatus(
                            actorId,
                            u.id,
                            u.status === 'inactive' ? 'active' : 'inactive'
                          );
                          bumpVersion();
                        } catch {
                          // Guard prevents deactivating last active admin
                        }
                      }}
                      theme={themeMode}
                    />
                  </View>
                </PosCard>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Add Employee Sheet */}
      <SheetModal
        visible={addOpen}
        title={tr('emp.addEmployee')}
        onClose={() => setAddOpen(false)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={addErrors} colors={colors} />
        <PosInput label={tr('emp.name')} value={empName} onChangeText={setEmpName} colors={colors} />
        <PosInput
          label={tr('emp.username')}
          value={empUsername}
          onChangeText={setEmpUsername}
          autoCapitalize="none"
          colors={colors}
        />
        <PosInput
          label={tr('emp.pin')}
          value={empPin}
          onChangeText={setEmpPin}
          keyboardType="number-pad"
          maxLength={8}
          colors={colors}
        />
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>{tr('emp.role')}</Text>
        <View style={styles.wrapRow}>
          {ROLES.map((r) => (
            <FilterChip
              key={r}
              label={r}
              selected={empRole === r}
              onPress={() => setEmpRole(r)}
              colors={colors}
            />
          ))}
        </View>
        <PosButton label={tr('common.save')} onPress={handleAddEmployee} theme={themeMode} />
      </SheetModal>

      {/* Reset PIN Sheet */}
      <SheetModal
        visible={Boolean(pinTarget)}
        title={`${tr('emp.resetPin')}: ${pinTarget?.name ?? ''}`}
        onClose={() => setPinTargetId(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={pinErrors} colors={colors} />
        <PosInput
          label={tr('emp.newPin')}
          value={newPin}
          onChangeText={setNewPin}
          keyboardType="number-pad"
          maxLength={8}
          colors={colors}
        />
        <PosButton label={tr('common.confirm')} onPress={handleResetPin} theme={themeMode} />
      </SheetModal>

      {/* Role & Permissions Matrix Sheet */}
      <SheetModal
        visible={Boolean(permTarget)}
        title={`${tr('emp.permissions')}: ${permTarget?.name ?? ''}`}
        onClose={() => setPermTargetId(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={permErrors} colors={colors} />
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>{tr('emp.role')}</Text>
        <View style={styles.wrapRow}>
          {ROLES.map((r) => (
            <FilterChip
              key={r}
              label={r}
              selected={permRole === r}
              onPress={() => {
                setPermRole(r);
                setSelectedPerms([...DEFAULT_ROLE_PERMISSIONS[r]]);
              }}
              colors={colors}
            />
          ))}
        </View>
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>
          {tr('emp.permissions')} ({selectedPerms.length}/{ALL_PERMISSIONS.length})
        </Text>
        <View style={styles.wrapRow}>
          {ALL_PERMISSIONS.map((perm) => (
            <FilterChip
              key={perm}
              label={perm}
              selected={selectedPerms.includes(perm)}
              onPress={() => togglePermission(perm)}
              colors={colors}
            />
          ))}
        </View>
        <PosButton label={tr('common.save')} onPress={handleSavePermissions} theme={themeMode} />
      </SheetModal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxxl },
  maxWidthWrap: { width: '100%', maxWidth: 840, alignSelf: 'center', gap: SPACING.md },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  flex1: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  subLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600', marginTop: SPACING.xs },
});
