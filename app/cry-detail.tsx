/**
 * Full cry detail screen.
 * Opened from notifications (like/comment) or anywhere a cry_id is available.
 * Route: /cry-detail?id=UUID
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  ActivityIndicator, TextInput, Keyboard,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from 'expo-router';
import { emotionById } from '../lib/emotions';
import { useAuth } from '../lib/auth';
import {
  getCry, likeCry, unlikeCry, hugCry, unhugCry, getComments, addComment, deleteComment,
  likeComment, unlikeComment, recordView, getViewCount,
  SocialCry, Comment, isCryNotifyMuted, setCryNotifyMuted,
} from '../lib/social';
import { supabase } from '../lib/supabase';
import { getWaitingMedia } from '../lib/storage';
import { useTheme, themedStyles } from '../lib/themes';
import { Avatar } from '../components/Avatar';
import { TagPills } from '../components/TagPills';
import { Drops } from '../components/Drops';
import { EmotionIcon } from '../components/EmotionIcon';
import { ActionSheet } from '../components/ActionSheet';
import { ReportSheet } from '../components/ReportSheet';
import { ReactorsSheet } from '../components/ReactorsSheet';
import { CrySkeleton } from '../components/Skeleton';
import { AudioPlayer } from '../components/AudioPlayer';
import { CryPhoto } from '../components/CryPhoto';
import { fullDateTime } from '../lib/format';
import { placeLabel } from '../lib/city';
import { tapLight, tapMedium, success } from '../lib/haptics';
import { UiIcon } from '../components/UiIcon';
import { Tear } from '../components/EmotionIcon';
import { cryScreenOpened, cryScreenClosed } from '../lib/ads';
import { TEXT_SECONDARY, TEXT_TERTIARY } from '../lib/colors';
import { confirm, done, notice } from '../lib/dialogs';
import { askToBlock } from '../lib/block';

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function CryDetailScreen() {
  const s = useS();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme: { accent } } = useTheme();
  const router = useRouter();
  const { session } = useAuth();

  // Tells the ad gate a cry is being read, however it was opened, so going
  // back never lands on a full-screen ad. See lib/ads.ts.
  useEffect(() => {
    cryScreenOpened();
    return cryScreenClosed;
  }, []);

  const [cry, setCry] = useState<SocialCry | null>(null);
  const [loading, setLoading] = useState(true);
  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [hugged, setHugged] = useState(false);
  const [hugCount, setHugCount] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [posting, setPosting] = useState(false);
  const [commentsDisabled, setCommentsDisabled] = useState(false);
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Kept after closing, so the title does not vanish while the menu slides away.
  const [menuComment, setMenuComment] = useState<Comment | null>(null);
  const [commentMenuOpen, setCommentMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reactorsOpen, setReactorsOpen] = useState(false);
  const [reportComment, setReportComment] = useState<Comment | null>(null);
  const [viewCount, setViewCount] = useState(0);
  const [failed, setFailed] = useState(false);
  // Null when you don't follow them: then there is nothing to mute.
  const [muted, setMuted] = useState<boolean | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    setCommentsDisabled(false);
    setFailed(false);
    (async () => {
      try {
        const [cryData, commentData] = await Promise.all([
          getCry(id),
          getComments(id).catch(() => null),
        ]);
        if (cryData) {
          // The author sees a photo that has not been uploaded yet.
          const waiting = session?.user.id === cryData.user_id
            ? await getWaitingMedia(cryData.id, cryData.user_id) : {};
          setCry({
            ...cryData,
            photo_uri: waiting.photoUri ?? cryData.photo_uri,
            audio_uri: waiting.audioUri ?? cryData.audio_uri,
          });
          setLiked(cryData.liked_by_me);
          setLikeCount(cryData.like_count);
          setHugged(cryData.hugged_by_me);
          setHugCount(cryData.hug_count);

          const isOwner = cryData.user_id === session?.user.id;

          // Only the author is told how many people sat with this, and only
          // when it could have been seen at all — a private cry would report
          // nothing forever, which is noise on an already tender screen.
          if (isOwner) {
            if (cryData.visibility !== 'only_me') getViewCount(id).then(setViewCount);
          } else {
            recordView(id);
          }

          if (!isOwner) {
            const { data: ownerProfile } = await supabase
              .from('profiles')
              .select('allow_comments')
              .eq('id', cryData.user_id)
              .single();
            if (ownerProfile?.allow_comments === false) {
              setCommentsDisabled(true);
            }
          }
        }
        if (commentData) setComments(commentData);
      } catch (e) {
        console.warn('[cry-detail] load failed:', e);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [id, session?.user.id]);
  useFocusEffect(load);

  // Only the menu needs this, so the cry never waits for it.
  const authorId = cry?.user_id;
  const me = session?.user.id;
  useEffect(() => {
    if (!me || !authorId || me === authorId) return;
    let gone = false;
    Promise.all([
      supabase.from('follows').select('id').eq('follower_id', me).eq('following_id', authorId).maybeSingle(),
      isCryNotifyMuted(authorId),
    ]).then(([follow, isMuted]) => { if (!gone) setMuted(follow.data ? isMuted : null); }).catch(() => {});
    return () => { gone = true; };
  }, [me, authorId]);

  async function toggleMute() {
    if (!cry) return;
    const next = !muted;
    if (!(await setCryNotifyMuted(cry.user_id, next))) {
      notice('Not changed', 'Check your connection and try again.');
      return;
    }
    setMuted(next);
    done(next ? `@${cry.profile.username}'s cries are muted` : `You'll hear about @${cry.profile.username}'s cries again`);
  }

  async function handleBlock() {
    if (cry && await askToBlock(cry.user_id, cry.profile.username)) router.back();
  }

  async function toggleLike() {
    if (!session || !cry) return;
    const next = !liked;
    // Only on the way in. Taking a like back shouldn't feel like anything.
    if (next) tapLight();
    setLiked(next);
    setLikeCount(c => c + (next ? 1 : -1));
    try {
      if (next) await likeCry(cry.id); else await unlikeCry(cry.id);
    } catch {
      // Roll the optimistic update back (e.g. offline)
      setLiked(!next);
      setLikeCount(c => c + (next ? -1 : 1));
    }
  }

  async function toggleHug() {
    if (!session || !cry) return;
    const next = !hugged;
    // Deliberately heavier than a like. On a cry about someone's worst night
    // the difference between the two is most of the meaning, and the hand
    // should be able to tell them apart without looking.
    if (next) tapMedium();
    setHugged(next);
    setHugCount(c => c + (next ? 1 : -1));
    try {
      if (next) await hugCry(cry.id); else await unhugCry(cry.id);
    } catch {
      // Roll the optimistic update back (e.g. offline)
      setHugged(!next);
      setHugCount(c => c + (next ? -1 : 1));
    }
  }

  async function confirmDeleteComment(c: Comment) {
    const yes = await confirm({
      title: 'Delete this comment?', message: 'Any replies to it go too.',
      action: 'Delete', cancel: 'Keep it', icon: 'trash',
    });
    if (!yes) return;
    if (!(await deleteComment(c.id))) {
      notice('Not deleted', 'Your comment is still there. Check your connection and try again.');
      return;
    }
    // DB cascades replies; mirror that locally
    setComments(prev => prev.filter(x => x.id !== c.id && x.parent_comment_id !== c.id));
  }

  // Replies are flattened into a single level, so the thread itself can't show
  // who a reply answers once more than two people are talking. Putting the
  // handle in the text is what survives — it's the only record of the target.
  function startReply(c: Comment) {
    setReplyTo(c);
    setCommentText(prev => `@${c.profile.username} ${prev.replace(/^@\w+\s+/, '')}`);
  }

  function cancelReply() {
    const handle = replyTo ? `@${replyTo.profile.username} ` : '';
    setReplyTo(null);
    if (handle) setCommentText(prev => (prev.startsWith(handle) ? prev.slice(handle.length) : prev));
  }

  const scrollRef = useRef<ScrollView>(null);

  async function submitComment() {
    if (!commentText.trim() || !session) return;
    setPosting(true);
    try {
      // Replies always attach to the top-level comment so threads stay one
      // level deep (replying to a reply targets its parent thread).
      const parentId = replyTo ? (replyTo.parent_comment_id ?? replyTo.id) : undefined;
      const c = await addComment(id!, commentText.trim(), parentId);
      if (c) {
        success();
        setComments(prev => [...prev, c]);
        // The keyboard covered the comment that was just posted, so it looked
        // as though nothing had happened. A new top-level comment lands at the
        // bottom; a reply sits inside its thread, which is already in view.
        Keyboard.dismiss();
        if (!parentId) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 250);
      }
      setCommentText('');
      setReplyTo(null);
    } catch (e: any) {
      if (e?.code === 'COMMENTS_DISABLED') {
        setCommentsDisabled(true); // swap input for the notice bar
      } else {
        notice('Comment not posted', 'Check your connection and try again.');
      }
    }
    setPosting(false);
  }

  async function toggleCommentLike(c: Comment) {
    if (!session) return;
    const next = !c.liked_by_me;
    if (next) tapLight();
    setComments(prev => prev.map(x => x.id === c.id
      ? { ...x, liked_by_me: next, like_count: x.like_count + (next ? 1 : -1) }
      : x));
    try {
      if (next) await likeComment(c.id); else await unlikeComment(c.id);
    } catch {
      // Roll back the optimistic update (e.g. offline)
      setComments(prev => prev.map(x => x.id === c.id
        ? { ...x, liked_by_me: !next, like_count: x.like_count + (next ? -1 : 1) }
        : x));
    }
  }

  const emotion = cry ? emotionById(cry.emotion) : null;
  const isOwn = session?.user.id === cry?.user_id;
  const where = cry ? placeLabel(cry.place_name, cry.country_code, cry.country) : '';

  /**
   * The ⋯ used to fire a report dialog the moment it was tapped. Three dots
   * read as "more options" everywhere else, so nobody found reporting and
   * anyone who pressed it by accident landed in a report they never wanted.
   * It now opens a menu that says what it does.
   */
  function openCryMenu() {
    if (cry) setMenuOpen(true);
  }

  function openCommentMenu(c: Comment) {
    setMenuComment(c);
    setCommentMenuOpen(true);
  }

  if (loading) {
    return (
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.header}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={s.backBtn}>
            <Text style={[s.backTxt, { color: accent }]}>←</Text>
          </TouchableOpacity>
        </View>
        <CrySkeleton />
      </SafeAreaView>
    );
  }

  if (!cry) {
    return (
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.header}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={s.backBtn}>
            <Text style={[s.backTxt, { color: accent }]}>←</Text>
          </TouchableOpacity>
        </View>
        <View style={s.empty}>
          <View style={{ opacity: 0.3 }}><Tear size={40} filled={false} color="#4a5568" /></View>
          <Text style={s.emptyTxt}>{failed ? "Can't reach Teardrop" : 'Cry not found'}</Text>
          {failed ? (
            <TouchableOpacity
              style={[s.retry, { backgroundColor: accent }]}
              onPress={() => { setLoading(true); load(); }}
              activeOpacity={0.85} accessibilityRole="button"
            >
              <Text style={s.retryTxt}>Try again</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={s.backBtn}>
          <Text style={[s.backTxt, { color: accent }]}>←</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>Cry</Text>
        {isOwn && cry ? (
          <TouchableOpacity
            style={s.backBtn}
            onPress={() => router.push(`/log-cry?editId=${cry.id}`)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Edit this cry"
          >
            <UiIcon name="pencil" size={18} color="#94a3b8" />
          </TouchableOpacity>
        ) : !isOwn && session && cry ? (
          <TouchableOpacity
            style={s.backBtn}
            onPress={openCryMenu}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Options: mute, report or block"
          >
            <UiIcon name="ellipsis" size={20} color={TEXT_TERTIARY} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 36 }} />
        )}
      </View>

      <KeyboardAvoidingView
        behavior="padding"
        automaticOffset
        style={{ flex: 1 }}
      >
        <ScrollView ref={scrollRef} contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
          {/* Profile row */}
          <TouchableOpacity
            style={s.profileRow}
            activeOpacity={0.75}
            onPress={() => router.push(`/user-profile?id=${cry.user_id}`)}
          >
            <Avatar uri={cry.profile.avatar_uri} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={s.profileName}>{cry.profile.display_name}</Text>
              <Text style={s.profileHandle}>@{cry.profile.username}</Text>
            </View>
            <Text style={s.profileArrow}>›</Text>
          </TouchableOpacity>

          {/* The whole screen is about one cry, so the feeling heads it rather
              than sitting in a chip. The date and intensity read as its caption. */}
          <View style={s.emotionHead}>
            <EmotionIcon emotion={cry.emotion} size={72} label={emotion?.label ?? cry.emotion} />
            <View style={{ gap: 6, flex: 1 }}>
              <Text style={[s.emotionLabel, { color: emotion?.color ?? '#6fe0e6' }]}>
                {emotion?.label ?? cry.emotion}
              </Text>
              <Text style={s.dateText}>{fullDateTime(cry.created_at)}</Text>
              {where ? (
                <View style={s.where}>
                  <UiIcon name="mapPin" size={14} color={TEXT_SECONDARY} />
                  <Text style={s.whereTxt}>{where}</Text>
                </View>
              ) : null}
              <Drops intensity={cry.intensity} color={emotion?.color} />
            </View>
          </View>

          <TagPills tags={cry.tags} />

          {cry.photo_uri
            ? <CryPhoto uri={cry.photo_uri} style={s.photo} />
            : null}
          {cry.note
            ? <View style={s.noteBox}><Text style={s.noteText}>{cry.note}</Text></View>
            : null}
          {cry.audio_uri ? <AudioPlayer uri={cry.audio_uri} /> : null}

          {/* Like + Hug */}
          <View style={s.likeRow}>
            {!isOwn && session && (
              <>
                <TouchableOpacity style={s.likeBtn} onPress={toggleLike} activeOpacity={0.75}>
                  <Tear size={18} filled={liked} color={liked ? accent : TEXT_TERTIARY} />
                  <Text style={[s.likeTxt, liked && { color: accent }]}>
                    {liked ? 'Liked' : 'Like'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={s.likeBtn} onPress={toggleHug} activeOpacity={0.75}
                  accessibilityRole="button" accessibilityLabel={hugged ? 'Remove hug' : 'Send a hug'}
                >
                  <UiIcon name="heartHandshake" size={18} color={TEXT_TERTIARY} />
                  <Text style={[s.likeTxt, hugged && { color: accent }]}>
                    {hugged ? 'Hugged' : 'Hug'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
            {(likeCount > 0 || hugCount > 0) && (
              <TouchableOpacity
                onPress={() => setReactorsOpen(true)}
                activeOpacity={0.6}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="See who reacted"
              >
                <Text style={s.likeCount}>
                  {[
                    likeCount > 0 ? `${likeCount} ${likeCount === 1 ? 'like' : 'likes'}` : null,
                    hugCount > 0 ? `${hugCount} ${hugCount === 1 ? 'hug' : 'hugs'}` : null,
                  ].filter(Boolean).join(' · ')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/*
            Seen by — author's eyes only, and never at zero. "Seen by 0" on
            something you struggled to write is the one number that would hurt,
            and it is the easiest one to leave out.
          */}
          {isOwn && viewCount > 0 && (
            <Text style={s.seenBy}>
              Seen by {viewCount} {viewCount === 1 ? 'person' : 'people'}
            </Text>
          )}

          {/* Comments — one-level threads: top-level comments with replies below */}
          <Text style={s.sectionLabel}>COMMENTS</Text>
          {commentsDisabled ? (
            <View style={s.commentsOffRow}>
              <UiIcon name="messageCircle" size={14} color={TEXT_TERTIARY} />
              <Text style={s.commentsOffTxt}>Comments have been turned off</Text>
            </View>
          ) : comments.length === 0 ? (
            <Text style={s.noComments}>No comments yet</Text>
          ) : (
            comments
              .filter(c => !c.parent_comment_id)
              .map(parent => (
                <View key={parent.id}>
                  <CommentItem
                    comment={parent}
                    accent={accent}
                    isOwn={parent.user_id === session?.user.id}
                    canInteract={!!session}
                    onLike={() => toggleCommentLike(parent)}
                    onReply={() => startReply(parent)}
                    onDelete={() => confirmDeleteComment(parent)}
                    onReport={() => openCommentMenu(parent)}
                  />
                  {comments
                    .filter(r => r.parent_comment_id === parent.id)
                    .map(reply => (
                      <View key={reply.id} style={s.replyIndent}>
                        <CommentItem
                          comment={reply}
                          accent={accent}
                          isOwn={reply.user_id === session?.user.id}
                          canInteract={!!session}
                          onLike={() => toggleCommentLike(reply)}
                          onReply={() => startReply(reply)}
                          onDelete={() => confirmDeleteComment(reply)}
                          onReport={() => openCommentMenu(reply)}
                        />
                      </View>
                    ))}
                </View>
              ))
          )}
          <View style={{ height: 100 }} />
        </ScrollView>

        {/* Comment input — hidden entirely when comments are disabled */}
        {session && !commentsDisabled && (
          <View>
          {replyTo && (
            <View style={s.replyingBar}>
              <Text style={s.replyingTxt} numberOfLines={1}>
                Replying to <Text style={{ color: accent }}>@{replyTo.profile.username}</Text>
              </Text>
              <TouchableOpacity onPress={cancelReply} hitSlop={8}>
                <View style={s.replyingClose}><UiIcon name="x" size={16} color={TEXT_TERTIARY} /></View>
              </TouchableOpacity>
            </View>
          )}
          <View style={s.inputRow}>
            <TextInput
              style={s.inputField}
              value={commentText}
              onChangeText={setCommentText}
              placeholder={replyTo ? `Reply to @${replyTo.profile.username}…` : 'Add a comment…'}
              placeholderTextColor={TEXT_TERTIARY}
              multiline
              maxLength={500}
            />
            <TouchableOpacity
              style={[s.sendBtn, { backgroundColor: accent }, (!commentText.trim() || posting) && { opacity: 0.4 }]}
              onPress={submitComment}
              disabled={!commentText.trim() || posting}
            >
              {posting
                ? <ActivityIndicator size="small" color="#0d1117" />
                : <Text style={s.sendTxt}>↑</Text>}
            </TouchableOpacity>
          </View>
          </View>
        )}
      </KeyboardAvoidingView>

      {cry && (
        <ReactorsSheet
          cryId={cry.id}
          visible={reactorsOpen}
          onClose={() => setReactorsOpen(false)}
        />
      )}
      <ActionSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="This cry"
        actions={[
          ...(muted === null ? [] : [muted
            ? { icon: 'bell', label: `Unmute @${cry.profile.username}`, hint: 'Hear when they log a cry again', onPress: toggleMute }
            : { icon: 'bellOff', label: `Mute @${cry.profile.username}`, hint: 'No notifications when they log a cry', onPress: toggleMute }]),
          { icon: 'flag', label: 'Report cry', hint: 'Tell us what is wrong with it', onPress: () => setReportOpen(true) },
          { icon: 'ban', label: `Block @${cry.profile.username}`, hint: "You won't see each other", destructive: true, onPress: handleBlock },
        ]}
      />
      <ActionSheet
        visible={commentMenuOpen}
        onClose={() => setCommentMenuOpen(false)}
        title={`@${menuComment?.profile.username}'s comment`}
        actions={[
          { icon: 'flag', label: 'Report comment', hint: 'Tell us what is wrong with it', onPress: () => setReportComment(menuComment) },
        ]}
      />
      {cry && (
        <ReportSheet
          visible={reportOpen}
          onClose={() => setReportOpen(false)}
          target="cry"
          targetId={cry.id}
          authorId={cry.user_id}
          authorUsername={cry.profile?.username}
        />
      )}
      {reportComment && (
        <ReportSheet
          visible={!!reportComment}
          onClose={() => setReportComment(null)}
          target="comment"
          targetId={reportComment.id}
          authorId={reportComment.user_id}
          authorUsername={reportComment.profile.username}
        />
      )}
    </SafeAreaView>
  );
}

// ─── Comment bubble with like + reply actions ─────────────────────────────────

function CommentItem({ comment, accent, isOwn, canInteract, onLike, onReply, onDelete, onReport }: {
  comment: Comment;
  accent: string;
  isOwn: boolean;
  canInteract: boolean;
  onLike: () => void;
  onReply: () => void;
  onDelete: () => void;
  onReport: () => void;
}) {
  const s = useS();
  return (
    <View style={s.commentRow}>
      <Avatar uri={comment.profile.avatar_uri} size={30} />
      <View style={{ flex: 1 }}>
        <TouchableOpacity
          style={s.commentBubble}
          activeOpacity={isOwn ? 0.7 : 1}
          onLongPress={isOwn ? onDelete : undefined}
          delayLongPress={400}
          accessibilityHint={isOwn ? 'Hold to delete your comment' : undefined}
        >
          <Text style={[s.commentUser, { color: accent }]}>{comment.profile.display_name}</Text>
          <Text style={s.commentText}>{comment.content}</Text>
        </TouchableOpacity>
        {canInteract && (
          <View style={s.commentActions}>
            <TouchableOpacity onPress={onLike} hitSlop={8} accessibilityRole="button" accessibilityLabel="Like comment">
              <View style={s.commentLikeRow}>
                <Tear size={14} filled={comment.liked_by_me} color={comment.liked_by_me ? accent : TEXT_TERTIARY} />
                {comment.like_count > 0 ? (
                  <Text style={[s.commentAction, comment.liked_by_me && { color: accent }]}>
                    {comment.like_count}
                  </Text>
                ) : null}
              </View>
            </TouchableOpacity>
            <TouchableOpacity onPress={onReply} hitSlop={8} accessibilityRole="button" accessibilityLabel="Reply to comment">
              <Text style={s.commentAction}>Reply</Text>
            </TouchableOpacity>
            {/* Written out rather than hidden behind an icon: a comment was the
                one thing here that could not be reported at all. */}
            {!isOwn && (
              <TouchableOpacity onPress={onReport} hitSlop={8} accessibilityRole="button" accessibilityLabel="Report this comment">
                <Text style={s.commentAction}>Report</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const useS = themedStyles(accent => ({
  container: { flex: 1, backgroundColor: '#0d1117' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: '#1f2937',
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: accent, fontSize: 20 },
  headerTitle: { color: '#e2e8f0', fontSize: 17, fontWeight: '600' },

  content: { padding: 20, gap: 14 },

  profileRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#111827', borderRadius: 14,
    padding: 12, borderWidth: 1, borderColor: '#1f2937',
  },
  profileName: { color: '#e2e8f0', fontSize: 15, fontWeight: '600' },
  profileHandle: { color: TEXT_TERTIARY, fontSize: 13 },
  profileArrow: { color: TEXT_TERTIARY, fontSize: 20 },

  emotionHead: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  emotionLabel: { fontSize: 22, fontWeight: '700' },
  dateText: { color: TEXT_TERTIARY, fontSize: 13, fontVariant: ['tabular-nums'] },

  photo: { width: '100%', height: 200, borderRadius: 14, backgroundColor: '#1f2937' },
  noteBox: {
    backgroundColor: '#111827', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: '#1f2937',
  },
  noteText: { color: '#94a3b8', fontSize: 15, lineHeight: 22 },

  likeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  likeBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20,
    borderWidth: 1, borderColor: '#1f2937',
  },
  likeTxt: { color: TEXT_TERTIARY, fontSize: 15, fontWeight: '600' },
  likeTxtActive: { color: accent },
  likeCount: { color: TEXT_TERTIARY, fontSize: 13 },
  // Deliberately the quietest text on the screen. It is reassurance, not a score.
  seenBy: { color: TEXT_TERTIARY, fontSize: 13, marginTop: 2 },

  sectionLabel: {
    color: TEXT_TERTIARY, fontSize: 11,
    letterSpacing: 1, textTransform: 'uppercase', marginTop: 8,
  },
  noComments: { color: TEXT_TERTIARY, fontSize: 13 },
  commentRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  commentBubble: {
    flex: 1, backgroundColor: '#111827', borderRadius: 10, padding: 10,
    borderWidth: 1, borderColor: '#1f2937',
  },
  commentUser: { color: accent, fontSize: 13, fontWeight: '600', marginBottom: 3 },
  commentText: { color: '#94a3b8', fontSize: 13, lineHeight: 18 },

  commentsOffTxt: { color: TEXT_TERTIARY, fontSize: 13 },
  commentsOffRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  commentActions: { flexDirection: 'row', gap: 16, marginTop: 4, marginLeft: 4 },
  commentLikeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  commentAction: { color: TEXT_TERTIARY, fontSize: 13, fontWeight: '600' },
  // A thread line rather than indentation alone: with replies flattened to one
  // level, plain indentation left it unclear where a thread started and ended.
  replyIndent: {
    marginLeft: 22, marginTop: 8, paddingLeft: 16,
    borderLeftWidth: 2, borderLeftColor: '#1f2937',
  },

  replyingBar: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: '#1f2937',
    backgroundColor: '#111827',
  },
  replyingTxt: { flex: 1, color: TEXT_TERTIARY, fontSize: 13 },
  replyingClose: { padding: 2 },

  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 10,
    paddingHorizontal: 16, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: '#1f2937',
    backgroundColor: '#0d1117',
  },
  inputField: {
    flex: 1, backgroundColor: '#111827', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 10,
    color: '#e2e8f0', fontSize: 15, maxHeight: 80,
    borderWidth: 1, borderColor: '#1f2937',
  },
  sendBtn: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: accent, alignItems: 'center', justifyContent: 'center',
  },
  sendTxt: { color: '#0d1117', fontSize: 17, fontWeight: '700' },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  where: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  whereTxt: { flexShrink: 1, color: TEXT_SECONDARY, fontSize: 13 },
  retry: { marginTop: 14, borderRadius: 14, paddingVertical: 11, paddingHorizontal: 24 },
  retryTxt: { color: '#0d1117', fontSize: 15, fontWeight: '700' },
  emptyTxt: { color: TEXT_SECONDARY, fontSize: 17 },
}));
