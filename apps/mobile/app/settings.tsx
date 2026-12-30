import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  createPassphraseBackupCrypto,
  evaluateStorageHealth,
  type BackupEnvelope,
} from '../../../packages/db/src/backup';
import { SUPPORTED_LOCALES } from '../../../packages/i18n/src';
import { SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { PosCard, PosInput, StatusBadge } from '../src/components/PosPrimitives';
import { useApp } from '../src/context/AppContext';

export default function SettingsScreen(): React.ReactElement {
  const { repo, locale, setLocale, themeMode, setThemeMode, colors, tr, bumpVersion } = useApp();
  const snap = repo.getSnapshot();

  const [passphrase, setPassphrase] = useState('');
  const [lastEnvelope, setLastEnvelope] = useState<BackupEnvelope | null>(null);
  const [backupMessage, setBackupMessage] = useState('');

  const estimatedBytes = JSON.stringify(snap).length;
  // Placeholder 256 MB available until expo-file-system freeDiskStorageAsync is wired in native build
  const storageHealth = evaluateStorageHealth(256 * 1024 * 1024, estimatedBytes);
  const storageTone =
    storageHealth.status === 'ok'
      ? 'success'
      : storageHealth.status === 'low'
        ? 'warning'
        : 'danger';

  const handleCreateBackup = async (): Promise<void> => {
    try {
      const crypto = passphrase.trim() ? createPassphraseBackupCrypto(passphrase) : undefined;
      const envelope = await repo.exportBackup(crypto);
      setLastEnvelope(envelope);
      setBackupMessage(
        `Backup created (${envelope.manifest.encrypted ? 'encrypted' : 'plain'}, SHA-256: ${envelope.manifest.checksumSha256.slice(0, 12)}...)`
      );
      bumpVersion();
    } catch (e) {
      setBackupMessage(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  const handleVerifyBackup = async (): Promise<void> => {
    if (!lastEnvelope) return;
    const crypto = passphrase.trim() ? createPassphraseBackupCrypto(passphrase) : undefined;
    const res = await repo.verifyBackupEnvelope(lastEnvelope, crypto);
    setBackupMessage(res.valid ? 'Backup checksum & payload verified OK.' : `Verify failed: ${res.error}`);
  };

  const handleRestoreBackup = async (): Promise<void> => {
    if (!lastEnvelope) return;
    try {
      const crypto = passphrase.trim() ? createPassphraseBackupCrypto(passphrase) : undefined;
      await repo.restoreBackup(lastEnvelope, crypto);
      setBackupMessage('Backup restored cleanly.');
      bumpVersion();
    } catch (e) {
      setBackupMessage(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.maxWidthWrap}>
          <PosCard colors={colors} style={styles.card}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>Language (EN / SI / TA)</Text>
            {SUPPORTED_LOCALES.map((item) => (
              <PosButton
                key={item.code}
                label={`${item.label}${locale === item.code ? ' (Active)' : ''}`}
                variant={locale === item.code ? 'primary' : 'secondary'}
                onPress={() => setLocale(item.code)}
                theme={themeMode}
              />
            ))}
          </PosCard>

          <PosCard colors={colors} style={styles.card}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>Appearance</Text>
            <PosButton
              label={`Switch to ${themeMode === 'light' ? 'Dark' : 'Light'} Mode`}
              variant="secondary"
              onPress={() => setThemeMode(themeMode === 'light' ? 'dark' : 'light')}
              theme={themeMode}
            />
          </PosCard>

          <PosCard colors={colors} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>{tr('bak.title')}</Text>
              <StatusBadge
                label={storageHealth.status.toUpperCase()}
                tone={storageTone}
                colors={colors}
              />
            </View>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {storageHealth.message} · Snapshots: {snap.backupHistory.length}
            </Text>

            <PosInput
              label={tr('bak.passphrase')}
              value={passphrase}
              onChangeText={setPassphrase}
              placeholder="Min 4 chars for AES-style encryption"
              colors={colors}
            />

            <PosButton
              label={tr('bak.createNow')}
              onPress={() => {
                void handleCreateBackup();
              }}
              theme={themeMode}
            />

            {lastEnvelope ? (
              <View style={styles.wrapRow}>
                <PosButton
                  label={tr('bak.verifyLast')}
                  variant="secondary"
                  onPress={() => {
                    void handleVerifyBackup();
                  }}
                  theme={themeMode}
                />
                <PosButton
                  label={tr('bak.restoreLast')}
                  variant="danger"
                  onPress={() => {
                    void handleRestoreBackup();
                  }}
                  theme={themeMode}
                />
              </View>
            ) : (
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {tr('bak.noneYet')}
              </Text>
            )}

            {backupMessage ? (
              <Text style={[styles.meta, { color: colors.textPrimary }]}>{backupMessage}</Text>
            ) : null}
          </PosCard>

          <PosCard colors={colors} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>{tr('sync.title')}</Text>
              <StatusBadge
                label={`${tr('sync.pending')}: ${repo.getSyncQueueSummary().pendingCount}`}
                tone={repo.getSyncQueueSummary().conflictCount > 0 ? 'warning' : 'success'}
                colors={colors}
              />
            </View>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {tr('sync.offlineReady')} ({tr('sync.conflicts')}: {repo.listSyncConflicts(true).length})
            </Text>
            {repo.listSyncConflicts(true).map((conflict) => (
              <View key={conflict.id} style={styles.card}>
                <Text style={[styles.meta, { color: colors.warning }]}>{conflict.conflictReason}</Text>
                <View style={styles.wrapRow}>
                  <PosButton
                    label={tr('sync.resolveKeep')}
                    variant="secondary"
                    onPress={() => {
                      const actorId = snap.users[0]?.id;
                      if (!actorId) return;
                      repo.resolveSyncConflict(actorId, conflict.id, 'keep_local');
                      bumpVersion();
                    }}
                    theme={themeMode}
                  />
                  <PosButton
                    label={tr('sync.resolveServer')}
                    variant="secondary"
                    onPress={() => {
                      const actorId = snap.users[0]?.id;
                      if (!actorId) return;
                      repo.resolveSyncConflict(actorId, conflict.id, 'accept_server');
                      bumpVersion();
                    }}
                    theme={themeMode}
                  />
                </View>
              </View>
            ))}
          </PosCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxxl },
  maxWidthWrap: { width: '100%', maxWidth: 840, alignSelf: 'center', gap: SPACING.md },
  card: { gap: SPACING.sm },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
  meta: { fontSize: TYPOGRAPHY.size.sm },
});
