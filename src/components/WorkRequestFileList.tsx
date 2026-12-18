import { Feather } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { usesDesktopLayout } from '@/lib/layoutMode';
import { attachFilesToWorkRequest } from '@/lib/workRequestFiles';
import {
  useAppStore,
  useCurrentRole,
  useCurrentWorker,
} from '@/store/useAppStore';
import { colors, fonts, radii, spacing, themed } from '@/theme';
import { JobDocument, WorkRequest } from '@/types';

/** The files (PDFs, and any photo documents) attached to a work request, newest first. */
export function useWorkRequestFiles(workRequestId: string | undefined): JobDocument[] {
  const jobDocuments = useAppStore((s) => s.jobDocuments);
  return useMemo(
    () =>
      workRequestId
        ? jobDocuments
            .filter((d) => d.workRequestId === workRequestId && d.kind !== 'text')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [jobDocuments, workRequestId]
  );
}

/**
 * A work request's Files: what office roles attached to it (dropped onto it in
 * the console, or picked with "Attach files"). Everyone sees and opens them;
 * the creator, the Operator and Field Supers may delete (RLS matches). The
 * Attach button is web only (the console and the phone web app) and hidden
 * from installers, who can't add files.
 */
export function WorkRequestFileList({ workRequest }: { workRequest: WorkRequest }) {
  const role = useCurrentRole();
  const me = useCurrentWorker();
  const workers = useAppStore((s) => s.workers);
  const isOnline = useAppStore((s) => s.isOnline);
  const flash = useAppStore((s) => s.flash);
  const deleteJobDocument = useAppStore((s) => s.deleteJobDocument);
  const files = useWorkRequestFiles(workRequest.id);
  const [picking, setPicking] = useState(false);
  // Two-click delete: the armed trash disarms after 4s if not clicked again.
  const [armedId, setArmedId] = useState<string | null>(null);
  useEffect(() => {
    if (!armedId) return;
    const timer = setTimeout(() => setArmedId(null), 4000);
    return () => clearTimeout(timer);
  }, [armedId]);

  const canAttach = Platform.OS === 'web' && role != null && role !== 'installer';
  const canManage = (doc: JobDocument) =>
    role === 'operator' ||
    role === 'field_super' ||
    (me != null && doc.workerId === me.id);
  const workerName = (id: string) =>
    workers.find((w) => w.id === id)?.name ?? 'Unknown';

  const open = (doc: JobDocument) => {
    if (doc.url) void WebBrowser.openBrowserAsync(doc.url);
  };

  const attach = async () => {
    if (picking) return;
    if (!isOnline) {
      flash('Attaching files needs a connection — try again once online', 'warning');
      return;
    }
    setPicking(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/*', 'video/*'],
        multiple: true,
      });
      if (result.canceled) return;
      const picked = result.assets
        .map((a) => a.file)
        .filter((f): f is File => f != null);
      if (picked.length > 0) await attachFilesToWorkRequest(workRequest, picked);
    } finally {
      setPicking(false);
    }
  };

  return (
    <View style={styles.wrap}>
      {files.length === 0 ? (
        <Text style={styles.muted}>
          {canAttach
            ? usesDesktopLayout()
              ? 'No files yet — drag PDFs or images onto this work request to attach them.'
              : 'No files yet.'
            : 'No files attached.'}
        </Text>
      ) : (
        files.map((doc) => (
          <View key={doc.id} style={styles.fileRow}>
            <Pressable
              style={({ pressed }) => [styles.fileMain, pressed && styles.pressed]}
              onPress={() => open(doc)}
              accessibilityLabel={`Open "${doc.title}"`}
            >
              <View style={styles.fileIcon}>
                <Feather
                  name={doc.kind === 'pdf' ? 'file-text' : 'image'}
                  size={15}
                  color={colors.primary}
                />
              </View>
              <View style={styles.fileText}>
                <Text style={styles.fileTitle} numberOfLines={1}>
                  {doc.title}
                </Text>
                <Text style={styles.fileMeta} numberOfLines={1}>
                  {doc.kind === 'pdf' ? 'PDF' : 'Image'} · {workerName(doc.workerId)} ·{' '}
                  {format(parseISO(doc.createdAt), 'MMM d, yyyy')}
                </Text>
              </View>
            </Pressable>
            {canManage(doc) && (
              <Pressable
                style={({ pressed }) => [
                  styles.deleteBtn,
                  armedId === doc.id && styles.deleteArmed,
                  pressed && styles.pressed,
                ]}
                hitSlop={6}
                onPress={() => {
                  if (armedId === doc.id) {
                    setArmedId(null);
                    deleteJobDocument(doc.id);
                  } else {
                    setArmedId(doc.id);
                  }
                }}
                accessibilityLabel={`Delete "${doc.title}"`}
              >
                <Feather
                  name="trash-2"
                  size={14}
                  color={armedId === doc.id ? colors.danger : colors.textTertiary}
                />
                {armedId === doc.id && (
                  <Text style={styles.deleteArmedText}>Delete?</Text>
                )}
              </Pressable>
            )}
          </View>
        ))
      )}
      {canAttach && (
        <Pressable
          style={({ pressed }) => [styles.attachBtn, pressed && styles.pressed]}
          disabled={picking}
          onPress={attach}
        >
          <Feather name="paperclip" size={13} color={colors.textSecondary} />
          <Text style={styles.attachText}>
            {picking ? 'Opening…' : 'Attach files'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    wrap: {
      gap: spacing.xs,
    },
    muted: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    fileRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    fileMain: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.xs,
      borderRadius: radii.sm,
    },
    fileIcon: {
      width: 30,
      height: 30,
      borderRadius: radii.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primaryDim,
    },
    fileText: {
      flex: 1,
      gap: 1,
    },
    fileTitle: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold,
      fontSize: 14,
    },
    fileMeta: {
      color: colors.textTertiary,
      fontFamily: fonts.regular,
      fontSize: 12,
    },
    deleteBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      padding: spacing.xs + 1,
      borderRadius: radii.sm,
    },
    deleteArmed: {
      backgroundColor: colors.dangerDim,
    },
    deleteArmedText: {
      color: colors.danger,
      fontFamily: fonts.semiBold,
      fontSize: 12,
    },
    attachBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: spacing.xs,
      marginTop: spacing.xs,
      paddingHorizontal: spacing.sm + 2,
      paddingVertical: spacing.xs + 1,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border,
    },
    attachText: {
      color: colors.textSecondary,
      fontFamily: fonts.medium,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.7,
    },
  })
);
