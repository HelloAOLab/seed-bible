import { EmptyState } from "../EmptyState/EmptyState";
import { DISCOVER_CARD_SELECTOR } from "./useDiscoverListNav";
import "./DiscoverPane.css";
import { effect, signal, useSignal } from "@preact/signals";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { useI18n } from "../../i18n/I18nManager";
import type { TabsManager, ReaderTab } from "../../managers/TabsManager";
import type {
  DiscoverManager,
  DiscoverScrollTarget,
} from "../../managers/DiscoverManager";
import type { ModalManager } from "../../managers/ModalManager";
import type { LoginManager } from "../../managers/LoginManager";
import type { FriendsManager } from "../../managers/FriendsManager";
import type { BibleDataManager } from "../../managers/BibleDataManager";
import { useTranslationShortName } from "../useTranslationShortName";
import {
  annotationVerseNumbers,
  annotationListHasOtherAuthors,
  findAnnotationChapterData,
  formatAnnotationVerseNumbers,
  groupAnnotationsByVerseRange,
  visibleChapterAnnotations,
  type Annotation,
  type AnnotationBranding,
  type AnnotationGroup,
  type AnnotationReplyThread,
  type AnnotationsManager,
} from "../../managers/AnnotationsManager";
import { setSafeHtml } from "../../managers/Sanitization";
import { getUserAnimalVisual } from "../../managers/SessionsManager";
import { MaterialIcon } from "../icons";
import {
  ContextMenuWithButton,
  ContextMenuItem,
} from "../ContextMenu/ContextMenu";
import { DiscoverSection } from "./DiscoverSection";
import { noTabHint } from "./DiscoveredResultsSections";
import { useAnnotationAuthorProfile } from "./useAnnotationAuthorProfile";
import { Avatar } from "../Avatar/Avatar";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  buildThreads,
  emphasizeVerses,
  type PanesManager,
} from "../../managers";
import {
  findScrollContainer,
  measureVisibleReaderBounds,
  readerScrollBehavior,
} from "../BibleReader/readerViewport";
import {
  parseVerseReference,
  type BookId,
  type VerseRef,
} from "../../managers/BibleDataManager";
import type { TranslationBookChapter } from "../../managers/FreeUseBibleAPI";

// Loaded lazily so its (and its CSS's) bundle is only fetched for the rare
// visitor who actually has a `recordOverride` active - see
// `AnnotationOverrideBanner`.
const AnnotationOverrideBanner = lazy(
  () => import("./AnnotationOverrideBanner")
);

/** How long a just-jumped-to annotation group or thread stays flashed (see
 * `AnnotationsSection`'s `highlight`). Matches the CSS fade in
 * DiscoverPane.css's `.sb-annotation-group--highlighted` rule. */
const HIGHLIGHT_DURATION_MS = 2000;

/** The longest a targeted note waits for the reader's jump to its verse. */
const VERSE_JUMP_WAIT_MS = 1000;

/** Identifies a verse-range group within its chapter. */
function annotationGroupKey(group: AnnotationGroup): string {
  return `${group.startVerseNumber ?? "chapter"}-${
    group.endVerseNumber ?? "chapter"
  }`;
}

/**
 * Resolves the display name of the book an annotation targets, using
 * whichever open tab currently has that chapter loaded, then any open tab's
 * translation book list. The book list matters while a new note follows the
 * reader to another chapter: the loaded chapter lags a download behind, and
 * without it the raw book id flashes up in the meantime. Null when neither
 * knows the book.
 */
export function findAnnotationBookName(
  annotation: Pick<Annotation, "bookId" | "chapterNumber"> &
    Partial<Pick<Annotation, "translationId">>,
  tabs: TabsManager
): string | null {
  const chapter = findAnnotationChapterData(annotation, tabs);
  if (chapter) {
    return chapter.book.name ?? chapter.book.commonName;
  }
  const catalogBook = tabs.tabs.value
    .map((tab) =>
      tab.readingState.translationBooks.value?.books.find(
        (b) => b.id === annotation.bookId
      )
    )
    .find((b) => b !== undefined);
  return catalogBook?.name ?? catalogBook?.commonName ?? null;
}

/**
 * {@link findAnnotationBookName}, falling back to the raw book id when no open
 * tab knows the book.
 */
export function annotationBookName(
  annotation: Pick<Annotation, "bookId" | "chapterNumber"> &
    Partial<Pick<Annotation, "translationId">>,
  tabs: TabsManager
): string {
  return findAnnotationBookName(annotation, tabs) ?? annotation.bookId;
}

/**
 * Formats an annotation's book/chapter/verse targeting, e.g. "Genesis 3:3-5,7".
 * `bookName` overrides the name looked up from the open tabs.
 */
export function annotationLocationLabel(
  annotation: Annotation,
  tabs: TabsManager,
  bookName: string = annotationBookName(annotation, tabs)
): string {
  const base = `${bookName} ${annotation.chapterNumber}`;
  const verseNumbers = annotationVerseNumbers(annotation);
  if (verseNumbers.length === 0) {
    return base;
  }
  return `${base}:${formatAnnotationVerseNumbers(verseNumbers)}`;
}

/** Renders an annotation's sanitized HTML body as a preview snippet. */
export function AnnotationPreview({
  html,
  onReferenceClick,
}: {
  html: string;
  onReferenceClick?: (ref: VerseRef) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (ref.current) {
      void setSafeHtml(html, ref.current);
    }
  }, [html]);

  const handleClick = (event: JSX.TargetedMouseEvent<HTMLSpanElement>) => {
    if (!onReferenceClick) {
      return;
    }
    const anchor = (event.target as HTMLElement).closest?.(
      "a.sb-verse-reference-link"
    );
    if (!anchor) {
      return;
    }
    const parsed = parseVerseReference(anchor.textContent ?? "");
    if (!parsed) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onReferenceClick(parsed);
  };

  return (
    <span
      ref={ref}
      className="sb-annotation-item-preview"
      dir="auto"
      onClick={handleClick}
    />
  );
}

function AnnotationAuthorAvatar(props: {
  userId: string;
  login: LoginManager;
  otherPeoplePresent?: boolean;
}) {
  const { userId, login, otherPeoplePresent = false } = props;
  const { name, pictureUrl } = useAnnotationAuthorProfile(userId, login);
  return (
    <Avatar
      imageUrl={pictureUrl.value}
      visual={getUserAnimalVisual(userId)}
      title={name.value}
      genericFallback={userId === login.userId.value && !otherPeoplePresent}
    />
  );
}

/**
 * Shows a comment annotation's author avatar and name, resolved live from
 * their profile by user id.
 */
export function AnnotationAuthor(props: {
  userId: string | null | undefined;
  login: LoginManager;
  otherPeoplePresent?: boolean;
}) {
  const { userId, login, otherPeoplePresent = false } = props;
  const { name, pictureUrl } = useAnnotationAuthorProfile(userId, login);
  const isSelf = userId === login.userId.value;
  const { t } = useI18n();

  if (!userId) {
    return null;
  }

  return (
    <span className="sb-annotation-comment-author">
      <Avatar
        imageUrl={pictureUrl.value}
        visual={getUserAnimalVisual(userId)}
        title={name.value}
        genericFallback={isSelf && !otherPeoplePresent}
      />
      {isSelf || name.value ? (
        <span className="sb-annotation-comment-author-name">
          {isSelf ? t("you", { defaultValue: "You" }) : name.value}
        </span>
      ) : null}
    </span>
  );
}

const annotationUpdatedTimeFormatterCache = new Map<
  string,
  Intl.DateTimeFormat
>();

export function getAnnotationUpdatedTimeFormatter(
  language: string
): Intl.DateTimeFormat {
  let formatter = annotationUpdatedTimeFormatterCache.get(language);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    annotationUpdatedTimeFormatterCache.set(language, formatter);
  }
  return formatter;
}

/** A comment annotation's author name plus its last-updated time. */
export function AnnotationCommentMeta(props: {
  annotation: Annotation;
  login: LoginManager;
  t: ReturnType<typeof useI18n>["t"];
  language: string;
  otherPeoplePresent?: boolean;
  /** The short name of the translation the note was written in, if it says. */
  translation?: string | null;
  /** Shown in place of the note's author, e.g. the branding it belongs to. */
  author?: ComponentChildren;
}) {
  const {
    annotation,
    login,
    language,
    otherPeoplePresent,
    translation,
    author,
  } = props;
  if (annotation.data.type !== "comment") {
    return null;
  }

  const updatedAtMs =
    annotation.data.updatedAtMs ?? annotation.data.createdAtMs;

  return (
    <span className="sb-annotation-comment-meta">
      {author ?? (
        <AnnotationAuthor
          userId={annotation.data.userId}
          login={login}
          otherPeoplePresent={otherPeoplePresent}
        />
      )}
      {updatedAtMs != null ? (
        <span className="sb-annotation-comment-updated">
          |{" "}
          {getAnnotationUpdatedTimeFormatter(language).format(
            new Date(updatedAtMs)
          )}
        </span>
      ) : null}
      {translation ? (
        <span className="sb-annotation-comment-translation">
          | {translation}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The note whose Edit item was chosen with the keyboard. Editing swaps the
 * list for the editor, so when the list comes back its note remounts and
 * would leave focus on the page. That note takes it back instead.
 */
let focusAfterEdit: string | null = null;
for (const type of ["pointerdown", "mousedown", "touchstart"]) {
  // A click after that means the keyboard is no longer how this is used.
  if (typeof document !== "undefined") {
    document.addEventListener(type, () => (focusAfterEdit = null), true);
  }
}

/**
 * Gives focus back to a note once its delete window has closed. The window
 * would hand focus back to the Delete menu item, which is gone by then, or to
 * the popup around the list. The note takes it first, which shows its ⋮, and
 * the ⋮ follows when it can. If the note was deleted, the card it was in (or
 * the one that took its place) takes it instead. Only the note in `list`
 * counts, since the same chapter can be open in another reader.
 */
function focusNoteWhenClosed(
  modals: ModalManager,
  modalId: string,
  annotationId: string,
  list: Element | null
) {
  // Taken now, before the window opens moves the list's Tab stop to its first
  // item, so a deleted note's place can still be found afterwards.
  const boxes = () =>
    Array.from(
      list?.querySelectorAll<HTMLElement>(DISCOVER_CARD_SELECTOR) ?? []
    );
  const index = boxes().findIndex((box) =>
    Array.from(box.querySelectorAll<HTMLElement>("[data-annotation-id]")).some(
      (el) => el.dataset.annotationId === annotationId
    )
  );
  const box = boxes()[index];
  let opened = false;
  const stop = effect(() => {
    const open = modals.modals.value.some((m) => m.id === modalId);
    if (open) {
      opened = true;
      return;
    }
    if (!opened) return;
    // Disposed after this run, so the callback below can't re-enter it.
    queueMicrotask(() => stop());
    // After the window's own focus handling has run.
    requestAnimationFrame(() => {
      const item = Array.from(
        (list ?? document).querySelectorAll<HTMLElement>(".sb-annotation-item")
      ).find((el) => el.dataset.annotationId === annotationId);
      const left = boxes();
      // Still there (another note on the verse), or the one that took its
      // place, and the list's Tab stop only when it can't be found.
      const target =
        item ??
        (box?.isConnected ? box : left[Math.min(index, left.length - 1)]) ??
        list?.querySelector<HTMLElement>('[tabindex="0"]');
      const active = document.activeElement;
      // Focus on something around the note (the page, the popup) counts as
      // lost; focus on anything else is left where it is.
      if (!target || (active && !active.contains(target))) return;
      target.focus();
      item?.querySelector<HTMLElement>(".sb-annotation-item-menu")?.focus();
    });
  });
}

function AnnotationItem(props: {
  annotation: Annotation;
  /** The verse label of the group this note belongs to, e.g. "Genesis 3:3-5". */
  label: string;
  isOwnAnnotation: boolean;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  login: LoginManager;
  bibleData: BibleDataManager;
  /** Runs when the note itself is clicked. Omitted where a click does nothing. */
  onSelect?: (annotation: Annotation) => void;
  onReferenceClick?: (ref: VerseRef) => void;
  otherPeoplePresent?: boolean;
  replies?: Annotation[];
  showReplies: boolean;
  onToggleReplies?: () => void;
  /** Shown above the note, e.g. a reply's "Replied to {author}" link. */
  repliedTo?: ComponentChildren;
  /**
   * The Custom Branding the note belongs to, which it's shown as written by.
   * Its notes can't be replied to.
   */
  branding?: AnnotationBranding;
}) {
  const {
    annotation,
    label,
    isOwnAnnotation,
    annotations,
    modals,
    toast,
    login,
    bibleData,
    onSelect,
    onReferenceClick,
    otherPeoplePresent,
    replies = [],
    showReplies,
    onToggleReplies,
    repliedTo,
    branding,
  } = props;
  const { t, language } = useI18n();
  // A branding's note is edited and deleted in its record.
  const inRecord = branding ? { recordName: branding.recordName } : undefined;
  const translation = useTranslationShortName(
    bibleData,
    annotation.translationId
  );

  const replyAuthorIds = [
    ...new Set(
      replies.flatMap((reply) => (reply.data.userId ? [reply.data.userId] : []))
    ),
  ].slice(0, 3);

  const itemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusAfterEdit !== annotation.id) return;
    const active = document.activeElement;
    // Only when focus was dropped; never take it from a control in use.
    if (
      active &&
      active !== document.body &&
      active !== document.documentElement
    ) {
      return;
    }
    focusAfterEdit = null;
    // The ⋮ is hidden until its note has focus or the pointer, and a hidden
    // control can't take focus. So the note takes it first, which shows the
    // ⋮, and the ⋮ it came from follows when it can.
    const item = itemRef.current;
    item?.focus();
    item?.querySelector<HTMLElement>(".sb-annotation-item-menu")?.focus();
  }, []);

  return (
    <div
      ref={itemRef}
      className="sb-annotation-item"
      data-annotation-id={annotation.id}
      // Focused by a "Replied to" link that jumps here.
      tabIndex={-1}
      dir="auto"
      onClick={onSelect ? () => onSelect(annotation) : undefined}
    >
      <div className="sb-annotation-item-main">
        {repliedTo}
        <AnnotationPreview
          html={annotation.data.html}
          onReferenceClick={onReferenceClick}
        />
        <AnnotationCommentMeta
          annotation={annotation}
          login={login}
          t={t}
          language={language}
          otherPeoplePresent={otherPeoplePresent}
          translation={translation}
          author={
            branding ? (
              <span className="sb-annotation-comment-author">
                <span className="sb-annotation-comment-author-name">
                  {branding.name}
                </span>
              </span>
            ) : undefined
          }
        />
        {/* The note's HTML may hold links and selectable text, so the note
            can't itself be a button. This transparent button sits behind the
            content (see the stylesheet) as the keyboard Tab stop for opening
            the verse; mouse clicks on the note reach the item's own onClick. */}
        {onSelect && annotation.verseNumber ? (
          <button
            type="button"
            className="sb-annotation-item-nav"
            aria-label={t("annotation-go-to-verse", {
              defaultValue: "Go to verse",
            })}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(annotation);
            }}
          />
        ) : null}
        <div className="sb-annotation-item-footer">
          {!branding && (
            <button
              className="sb-annotation-item-reply"
              onClick={(e) => {
                e.stopPropagation();
                annotations.createReply(annotation);
              }}
            >
              <MaterialIcon className="sb-annotation-item-footer-icon">
                reply
              </MaterialIcon>
              <span className="sb-annotation-item-reply-label">
                {t("reply", { defaultValue: "Reply" })}
              </span>
            </button>
          )}
          {replies.length > 0 && onToggleReplies && (
            <button
              aria-expanded={showReplies}
              className="sb-annotation-item-replies"
              onClick={(e) => {
                e.stopPropagation();
                onToggleReplies();
              }}
            >
              {!showReplies && (
                <span className="sb-annotation-item-replies-avatars">
                  {replyAuthorIds.map((authorId) => (
                    <AnnotationAuthorAvatar
                      key={authorId}
                      userId={authorId}
                      login={login}
                      otherPeoplePresent={otherPeoplePresent}
                    />
                  ))}
                </span>
              )}
              <span className="sb-annotation-item-replies-count">
                {t("replies-count", {
                  count: replies.length,
                  defaultValue_one: "{{count}} reply",
                  defaultValue_other: "{{count}} replies",
                })}
              </span>
              <MaterialIcon className="sb-annotation-item-footer-icon">
                {showReplies ? "keyboard_arrow_up" : "keyboard_arrow_down"}
              </MaterialIcon>
            </button>
          )}
        </div>
      </div>
      {isOwnAnnotation ? (
        <ContextMenuWithButton
          buttonClassName="sb-annotation-item-menu"
          label={t("annotation-options", {
            defaultValue: "Annotation options",
          })}
          onClick={(e) => e.stopPropagation()}
        >
          <ContextMenuItem
            onClick={(e) => {
              e.stopPropagation();
              // detail is 0 for a click made with Enter or Space.
              focusAfterEdit = e.detail === 0 ? annotation.id : null;
              if (inRecord) {
                annotations.editAnnotation(annotation, inRecord);
              } else {
                annotations.editAnnotation(annotation);
              }
            }}
          >
            <MaterialIcon className="sb-context-menu-item-icon">
              edit
            </MaterialIcon>
            {t("edit-annotation", { defaultValue: "Edit" })}
          </ContextMenuItem>
          <ContextMenuItem
            className="sb-context-menu-item--danger"
            onClick={(e) => {
              e.stopPropagation();
              // detail is 0 for a click made with Enter or Space.
              const byKeyboard = e.detail === 0;
              openDeleteAnnotationConfirm(
                modals,
                annotations,
                annotation,
                label,
                toast,
                {
                  replyCount: replies.length,
                  ...(inRecord && {
                    erase: () =>
                      annotations.deleteAnnotationAndRefresh(
                        annotation,
                        inRecord
                      ),
                  }),
                }
              );
              if (byKeyboard) {
                focusNoteWhenClosed(
                  modals,
                  `delete-annotation-confirm-${annotation.id}`,
                  annotation.id,
                  itemRef.current?.closest(
                    ".sb-discover-content-panel-scroll"
                  ) ?? null
                );
              }
            }}
          >
            <MaterialIcon className="sb-context-menu-item-icon">
              delete
            </MaterialIcon>
            {t("delete-annotation", { defaultValue: "Delete" })}
          </ContextMenuItem>
        </ContextMenuWithButton>
      ) : null}
    </div>
  );
}

/**
 * Room left between the top of the visible reader and a note too tall to
 * center, so it doesn't sit flush against the reader's edge.
 */
const TALL_NOTE_TOP_GAP_PX = 16;

/**
 * Centers `element` in the list that scrolls it, or lines its top up with the
 * list's when it's taller than the list. When that alone would leave it off
 * screen (the panel stacked below the scripture, or on a phone), also scrolls
 * the reader to center it in the part of the reader that can be seen, between
 * the phone header and the bottom toolbar. A tall element counts as on screen
 * when its top is: one taller than the list or than that visible part has its
 * top placed just below the visible part's instead, so its start isn't hidden.
 *
 * Centering in the reader isn't done otherwise: the compact panel beside the
 * scripture is sticky inside the reader, so scrolling the reader doesn't move
 * the note, and every jump would scroll the reader again by the same amount.
 * `scrollIntoView` isn't used for it either, since it would center the note
 * on the whole reader, under the header and toolbar too.
 */
function scrollToAnnotationElement(
  element: HTMLElement,
  behavior: ScrollBehavior = "auto"
) {
  const list = findScrollContainer(element);
  const rect = element.getBoundingClientRect();
  const tallerThanList = !!list && rect.height > list.clientHeight;
  let next: number | null = null;
  let shift = 0;
  if (list) {
    const listRect = list.getBoundingClientRect();
    const offset = tallerThanList
      ? rect.top - listRect.top
      : rect.top + rect.height / 2 - (listRect.top + listRect.height / 2);
    const maxScroll = Math.max(list.scrollHeight - list.clientHeight, 0);
    next = Math.min(Math.max(list.scrollTop + offset, 0), maxScroll);
    shift = next - list.scrollTop;
  }

  const outer = list ? findScrollContainer(list) : null;
  const { top, bottom } = measureVisibleReaderBounds(element, outer);
  const landedTop = rect.top - shift;
  const landedBottom = tallerThanList ? landedTop : rect.bottom - shift;
  if (list && next !== null) list.scrollTo({ top: next, behavior });
  if (landedTop >= top && landedBottom <= bottom) return;
  const tooTall = tallerThanList || rect.height > bottom - top;
  (outer ?? window).scrollBy({
    top: tooTall
      ? landedTop - top - TALL_NOTE_TOP_GAP_PX
      : landedTop + rect.height / 2 - (top + bottom) / 2,
    behavior,
  });
}

const FLASHED_CLASS = "sb-annotation-item--highlighted";
const flashTimers = new WeakMap<HTMLElement, number>();

function findAnnotationElement(scope: HTMLElement, annotationId: string) {
  return (
    Array.from(
      scope.querySelectorAll<HTMLElement>("[data-annotation-id]")
    ).find((el) => el.dataset.annotationId === annotationId) ?? null
  );
}

/**
 * Scrolls to the note with `annotationId` in the list `from` sits in, and
 * flashes it. Looked up from `from` rather than by a page-wide id, since the
 * same note can be on screen in more than one panel.
 */
function jumpToAnnotation(from: HTMLElement, annotationId: string) {
  let scope: HTMLElement | null = from.parentElement;
  let element: HTMLElement | null = null;
  while (scope && !element) {
    element = findAnnotationElement(scope, annotationId);
    scope = scope.parentElement;
  }
  if (!element) {
    return;
  }
  scrollToAnnotationElement(element, readerScrollBehavior());
  element.focus({ preventScroll: true });
  // Removed and re-added with a reflow between, so a second jump to the same
  // note restarts the flash. Set on the element directly so it doesn't wait
  // for (or get undone by) a render of the thread the note is in.
  window.clearTimeout(flashTimers.get(element));
  element.classList.remove(FLASHED_CLASS);
  void element.offsetWidth;
  element.classList.add(FLASHED_CLASS);
  const flashed = element;
  flashTimers.set(
    element,
    window.setTimeout(
      () => flashed.classList.remove(FLASHED_CLASS),
      HIGHLIGHT_DURATION_MS
    )
  );
}

/**
 * The line at the top of a reply that says what it answered, when that isn't
 * simply the note it sits under: "Replied to {author}" for a reply to a
 * reply, linking to that reply while it's shown, or that the note it answered
 * was removed (deleted, or by someone who isn't the user's friend, which
 * can't be told apart from here).
 */
function RepliedTo(props: {
  reply: Annotation;
  /** The reply it answered, when that's in the list. */
  target: Annotation | undefined;
  login: LoginManager;
}) {
  const { reply, target, login } = props;
  const { t } = useI18n();
  const answersReply = !!reply.data.replyToReply;
  const authorId = answersReply
    ? (target?.data.userId ?? reply.data.replyToReplyUserId)
    : null;
  const { name } = useAnnotationAuthorProfile(authorId, login);
  const text = !answersReply
    ? t("replied-to-removed-note", {
        defaultValue: "Replied to a note that was removed",
      })
    : authorId && authorId === login.userId.value
      ? t("replied-to-you", { defaultValue: "Replied to you" })
      : name.value
        ? t("replied-to", {
            author: name.value,
            defaultValue: "Replied to {{author}}",
          })
        : t("replied-to-a-reply", { defaultValue: "Replied to a reply" });

  return (
    <span className="sb-annotation-item-replied-to">
      <MaterialIcon className="sb-annotation-item-replied-to-icon">
        reply
      </MaterialIcon>
      {target ? (
        <button
          type="button"
          className="sb-annotation-item-replied-to-link"
          onClick={(e) => {
            e.stopPropagation();
            jumpToAnnotation(e.currentTarget, target.id);
          }}
        >
          {text}
        </button>
      ) : (
        <span>{text}</span>
      )}
    </span>
  );
}

/**
 * One note with its replies, which start folded away until the user unfolds
 * them or replies to the note (see `AnnotationsManager.openThreadIds`).
 * Shared by Discover's notes list and the mobile verse sheet.
 *
 * A reply whose note is gone heads a thread of its own (see `buildThreads`),
 * saying so at its top.
 */
export function AnnotationThread(props: {
  thread: AnnotationReplyThread;
  /** Every note in the thread's verse group, where a reply's "Replied to" link looks for the reply it answered. */
  groupAnnotations: readonly Annotation[];
  label: string;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  login: LoginManager;
  bibleData: BibleDataManager;
  /** Runs when a note in the thread is clicked. Omitted where a click does nothing. */
  onSelect?: (annotation: Annotation) => void;
  onReferenceClick?: (ref: VerseRef) => void;
  otherPeoplePresent?: boolean;
  ownAnnotations: ReadonlySet<Annotation>;
  /** The Custom Branding the thread belongs to, if it's one of its notes. */
  branding?: AnnotationBranding;
  id?: string;
  /** True while a note in this thread was just opened from elsewhere (see
   * `AnnotationsSection`'s `scrollToAnnotation` effect) — briefly flashes the
   * thread so the reader can find it. */
  highlighted?: boolean;
}) {
  const {
    thread: { annotation, replies },
    groupAnnotations,
    label,
    annotations,
    modals,
    toast,
    login,
    bibleData,
    onSelect,
    onReferenceClick,
    otherPeoplePresent,
    ownAnnotations,
    branding,
    id,
    highlighted,
  } = props;
  const showReplies = annotations.openThreadIds.value.has(annotation.id);
  // Every reply gets the line except one sitting under the very note it
  // answered, where it would say nothing new. A thread's head is only a reply
  // when its note is gone.
  const repliedTo = (reply: Annotation) => {
    const answeredId = reply.data.replyToReply;
    const underAnsweredNote = reply !== annotation && !answeredId;
    if (!reply.data.replyTo || underAnsweredNote) {
      return undefined;
    }
    return (
      <RepliedTo
        reply={reply}
        target={
          answeredId
            ? groupAnnotations.find((a) => a.id === answeredId)
            : undefined
        }
        login={login}
      />
    );
  };
  // Friends' annotations can appear in this same list; only
  // the author may edit or delete their own annotation.
  const isOwnAnnotation = ownAnnotations.has(annotation);
  return (
    <li
      className={`sb-annotation-thread${
        highlighted ? " sb-annotation-thread--highlighted" : ""
      }`}
      id={id}
    >
      <AnnotationItem
        annotation={annotation}
        repliedTo={repliedTo(annotation)}
        replies={replies}
        showReplies={showReplies}
        onToggleReplies={() =>
          annotations.setThreadOpen(annotation.id, !showReplies)
        }
        label={label}
        isOwnAnnotation={isOwnAnnotation}
        annotations={annotations}
        modals={modals}
        toast={toast}
        login={login}
        bibleData={bibleData}
        onSelect={onSelect}
        onReferenceClick={onReferenceClick}
        otherPeoplePresent={otherPeoplePresent}
        branding={branding}
      />
      {showReplies && replies.length > 0 && (
        <div className="sb-annotation-replies">
          <div className="sb-annotation-replies-border"></div>
          <ul className="sb-annotation-replies-list">
            {replies.map((reply) => (
              <li key={reply.id}>
                <AnnotationItem
                  annotation={reply}
                  repliedTo={repliedTo(reply)}
                  label={label}
                  isOwnAnnotation={ownAnnotations.has(reply)}
                  annotations={annotations}
                  modals={modals}
                  toast={toast}
                  login={login}
                  bibleData={bibleData}
                  onSelect={onSelect}
                  onReferenceClick={onReferenceClick}
                  otherPeoplePresent={otherPeoplePresent}
                  showReplies={false}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/**
 * One verse-range group of annotations: a collapsible header showing the
 * shared verse label, and (while expanded) the annotation rows themselves.
 * Starts expanded.
 */
function AnnotationGroupSection(props: {
  id: string;
  group: AnnotationGroup;
  /** The signed-in user's own notes in this chapter, which they may edit. */
  ownAnnotations: ReadonlySet<Annotation>;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  login: LoginManager;
  bibleData: BibleDataManager;
  tabs: TabsManager;
  panes: PanesManager;
  onReferenceClick?: (ref: VerseRef) => void;
  otherPeoplePresent?: boolean;
  /** True while this group is the target of a just-clicked annotated verse
   * number (see `AnnotationsSection`'s `scrollToAnnotation` effect) — briefly
   * flashes a highlight so the reader can find the note it jumped to. */
  highlighted?: boolean;
  /** The thread (by the id of the note heading it) to flash instead of the
   * whole group, when a note was opened from elsewhere. */
  highlightedThreadId?: string | null;
  /** The DOM id for the thread headed by the note `threadId`. */
  threadElementId: (threadId: string) => string;
  /** Runs when a note is clicked, as the reader jumps to its verse. */
  onNoteOpened?: () => void;
  /** The Custom Branding the group's notes belong to, if they're its. */
  branding?: AnnotationBranding;
}) {
  const {
    id,
    group,
    ownAnnotations,
    annotations,
    modals,
    toast,
    login,
    bibleData,
    tabs,
    panes,
    onReferenceClick,
    otherPeoplePresent,
    highlighted,
    highlightedThreadId,
    threadElementId,
    onNoteOpened,
    branding,
  } = props;
  const { t } = useI18n();
  const expanded = useSignal(true);
  const label = annotationLocationLabel(group.annotations[0]!, tabs);
  const threads = buildThreads(group);

  // A layout effect, so the notes are back in place before the scroll to this
  // group runs on the next frame.
  useLayoutEffect(() => {
    if (highlighted || highlightedThreadId) {
      expanded.value = true;
    }
  }, [highlighted, highlightedThreadId]);

  const selectAnnotation = async (annotation: Annotation) => {
    if (!annotation.verseNumber) {
      return;
    }
    const tab = tabs.tabs.value.find((t) => t.id === tabs.selectedTabId.value);
    if (!tab) {
      return;
    }

    panes.closeFullscreenPanes();
    onNoteOpened?.();
    // `translationId` is optional on the item; fall back to the tab's current
    // translation. `.peek()` avoids re-navigating when the tab changes it.
    await tab.readingState.selectTranslationAndChapter(
      tab.readingState.translationId.peek(),
      annotation.bookId,
      annotation.chapterNumber,
      { scrollToVerse: annotation.verseNumber }
    );

    emphasizeVerses(
      tab.readingState,
      {
        book: annotation.bookId as BookId,
        chapter: annotation.chapterNumber,
        verse: annotation.verseNumber,
        endVerse: annotation.endVerseNumber ?? undefined,
      },
      annotationVerseNumbers(annotation)
    );
  };

  return (
    <div
      className={`sb-annotation-group${
        highlighted ? " sb-annotation-group--highlighted" : ""
      }`}
      id={id}
    >
      <button
        type="button"
        className="sb-annotation-group-header"
        aria-expanded={expanded.value}
        aria-label={
          expanded.value
            ? t("annotation-group-collapse", {
                defaultValue: "Collapse group",
              })
            : t("annotation-group-expand", { defaultValue: "Expand group" })
        }
        onClick={() => (expanded.value = !expanded.value)}
      >
        <span className="sb-annotation-group-header-title">{label}</span>
        <MaterialIcon
          className={`sb-annotation-group-header-icon${
            expanded.value ? "" : " sb-annotation-group-header-icon--collapsed"
          }`}
        >
          expand_more
        </MaterialIcon>
      </button>
      {expanded.value ? (
        <ul className="sb-annotation-group-list">
          {threads.map((thread) => {
            return (
              <AnnotationThread
                key={thread.annotation.id}
                thread={thread}
                groupAnnotations={group.annotations}
                label={label}
                annotations={annotations}
                modals={modals}
                toast={toast}
                login={login}
                bibleData={bibleData}
                onSelect={(annotation) => void selectAnnotation(annotation)}
                onReferenceClick={onReferenceClick}
                otherPeoplePresent={otherPeoplePresent}
                ownAnnotations={ownAnnotations}
                branding={branding}
                id={threadElementId(thread.annotation.id)}
                highlighted={thread.annotation.id === highlightedThreadId}
              />
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export function AnnotationsSection(props: {
  tab: ReaderTab | null;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  login: LoginManager;
  bibleData: BibleDataManager;
  friends: FriendsManager;
  tabs: TabsManager;
  discover: DiscoverManager;
  panes: PanesManager;
  onReferenceClick?: (ref: VerseRef) => void;
  /**
   * Runs when a note is clicked, as the reader jumps to its verse. The
   * Discover popup closes on it, so the highlighted verse can be seen.
   */
  onNoteOpened?: () => void;
}) {
  const {
    tab,
    annotations,
    modals,
    toast,
    login,
    bibleData,
    friends,
    tabs,
    discover,
    panes,
    onReferenceClick,
    onNoteOpened,
  } = props;
  const { t } = useI18n();
  const title = t("notes", { defaultValue: "Notes" });
  const overrideBanner = annotations.hasRecordOverride ? (
    <Suspense fallback={null}>
      <AnnotationOverrideBanner />
    </Suspense>
  ) : null;

  // Namespaced by tab id so concurrently-rendered instances (e.g. the
  // toolbar-toggled Discover pane and a per-tab compact discover panel, or
  // several tabs' own compact panels in a split layout) never emit the same
  // DOM id for an unrelated verse-range group.
  const groupElementId = (groupKey: string) =>
    `sb-annotation-group-${tab?.id ?? "no-tab"}-${groupKey}`;
  const threadElementId = (threadId: string) =>
    `sb-annotation-thread-${tab?.id ?? "no-tab"}-${threadId}`;

  // What just got scrolled to, so it can flash a highlight: a whole group
  // (`threadId` null) or one thread in it. Cleared after HIGHLIGHT_DURATION_MS
  // so a second jump to the same place re-flashes instead of leaving the
  // highlight permanently on.
  const highlight = useSignal<{
    groupKey: string;
    threadId: string | null;
  } | null>(null);

  // Clicking an annotated verse number on desktop (BibleReader.tsx), or opening
  // a note from another screen (`openTodayAnnotationThread`), sets this once;
  // scroll to and highlight that note's thread or that verse's annotation group
  // if it's this tab's chapter, then clear it. The verse-group part mirrors
  // the mobile equivalent in BibleReaderToolbar.tsx
  // (`pendingAnnotationScrollVerse`).
  useEffect(() => {
    if (!tab) return;

    let frame = 0;
    let highlightTimer = 0;
    let settlingTarget: DiscoverScrollTarget | null = null;
    let verseJumpTarget: DiscoverScrollTarget | null = null;
    let verseJumpTimer = 0;
    const stoppedWaitingFor = signal<DiscoverScrollTarget | null>(null);

    const findTarget = (
      target: DiscoverScrollTarget
    ): { group: AnnotationGroup; threadId: string | null } | null => {
      const groups = groupAnnotationsByVerseRange(
        visibleChapterAnnotations(
          annotations,
          friends.friendIds.value,
          target.bookId,
          target.chapterNumber
        )
      );
      const { annotationId, verseNumber } = target;
      if (annotationId !== undefined) {
        for (const group of groups) {
          // By thread rather than `replyTo`: a reply whose note is gone heads
          // a thread of its own.
          const thread = buildThreads(group).find(
            (t) =>
              t.annotation.id === annotationId ||
              t.replies.some((reply) => reply.id === annotationId)
          );
          if (thread) {
            return { group, threadId: thread.annotation.id };
          }
        }
        return null;
      }
      if (verseNumber === undefined) {
        return null;
      }
      const group = groups.find((g) =>
        g.annotations.some((a) =>
          annotationVerseNumbers(a).includes(verseNumber)
        )
      );
      return group ? { group, threadId: null } : null;
    };

    const chapterHasVerse = (chapter: TranslationBookChapter, verse: number) =>
      chapter.chapter.content.some(
        (item) => item.type === "verse" && item.number === verse
      );

    // When the panel sits below the scripture text it shares the reader's
    // scroller, so a jump to a note and a jump to its verse fight and the last
    // one wins. The note waits for the chapter text and the verse jump, so it
    // always lands last. A verse the chapter lacks (left out by this
    // translation) is never jumped to or cleared, and a chapter that failed
    // to load never arrives, so neither is waited for. The verse jump is
    // waited for only so long: TabsLayout drops it silently when the verse
    // isn't drawn, and the note must still show. Beside the text or full
    // screen the two jumps don't share a scroller and the wait isn't needed,
    // but it costs only a frame there, which is simpler than telling the
    // layouts apart.
    const isReaderStillPlacing = (target: DiscoverScrollTarget) => {
      const { readingState } = tab;
      const chapter = readingState.chapterData.value;
      if (
        chapter?.book.id !== target.bookId ||
        chapter.chapter.number !== target.chapterNumber
      ) {
        return readingState.error.value === null;
      }
      const verse = readingState.scrollToVerse.value;
      if (verse === null || !chapterHasVerse(chapter, verse)) {
        return false;
      }
      if (stoppedWaitingFor.value === target) {
        return false;
      }
      if (verseJumpTarget !== target) {
        verseJumpTarget = target;
        window.clearTimeout(verseJumpTimer);
        verseJumpTimer = window.setTimeout(() => {
          stoppedWaitingFor.value = target;
        }, VERSE_JUMP_WAIT_MS);
      }
      return true;
    };

    const dispose = effect(() => {
      const target = discover.scrollToAnnotation.value;
      if (!target) return;
      if (
        (target.tabId !== undefined && target.tabId !== tab.id) ||
        target.bookId !== tab.readingState.bookId.value ||
        target.chapterNumber !== tab.readingState.chapterNumber.value
      ) {
        return;
      }

      const found = findTarget(target);
      // Left in place while the chapter's notes are still loading (in a tab
      // that was just opened on it, say): this effect re-runs when they
      // arrive, and the note can be found then. Once every list has loaded
      // without it, the target is dropped, or it would fire whenever a note
      // later lands on that verse. A friends list still being read counts as
      // loading, since an empty one would hide the friend's note; one whose
      // read failed doesn't, or the target would wait until a later refresh.
      if (!found) {
        const friendsKnown =
          friends.hasLoaded.value ||
          !login.userId.value ||
          !friends.isLoading.value;
        if (friendsKnown && settlingTarget !== target) {
          settlingTarget = target;
          void annotations
            .loadVisibleAnnotationsForChapter(
              target.bookId,
              target.chapterNumber
            )
            .catch(() => null)
            .then(() => {
              if (
                discover.scrollToAnnotation.peek() === target &&
                !findTarget(target)
              ) {
                discover.scrollToAnnotation.value = null;
              }
            });
        }
        return;
      }
      if (isReaderStillPlacing(target)) {
        return;
      }
      discover.scrollToAnnotation.value = null; // consume once

      const groupKey = annotationGroupKey(found.group);
      const { threadId } = found;
      const { annotationId } = target;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const flashed = document.getElementById(
          threadId !== null
            ? threadElementId(threadId)
            : groupElementId(groupKey)
        );
        // A reply deep in a thread taller than the panel would stay out of
        // view if the whole thread were centred. A folded thread doesn't
        // draw its replies, so the thread is centred instead.
        const reply =
          flashed && annotationId !== undefined && annotationId !== threadId
            ? findAnnotationElement(flashed, annotationId)
            : null;
        const target = reply ?? flashed;
        if (target) scrollToAnnotationElement(target);
      });

      window.clearTimeout(highlightTimer);
      highlight.value = { groupKey, threadId };
      highlightTimer = window.setTimeout(() => {
        highlight.value = null;
      }, HIGHLIGHT_DURATION_MS);
    });

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(highlightTimer);
      window.clearTimeout(verseJumpTimer);
      // The timer that would have cleared the highlight is gone; clear it now,
      // or the next highlight of the same group never restarts its animation.
      highlight.value = null;
      dispose();
    };
  }, [tab, discover, annotations, friends, login]);

  if (!tab) {
    return (
      <DiscoverSection title={title}>
        {overrideBanner}
        {noTabHint(t)}
      </DiscoverSection>
    );
  }

  const bookId = tab.readingState.bookId.value;
  const chapterNumber = tab.readingState.chapterNumber.value;
  if (!bookId || !chapterNumber) {
    return (
      <DiscoverSection title={title}>
        {overrideBanner}
        {noTabHint(t)}
      </DiscoverSection>
    );
  }

  const chapterAnnotations = visibleChapterAnnotations(
    annotations,
    friends.friendIds.value,
    bookId,
    chapterNumber
  );
  // Decided by which list a note came from rather than its `userId`, which
  // notes written while signed out don't have, and which a friend's note
  // could set to anyone.
  const ownAnnotations = new Set(
    annotations.getAnnotationsForChapter(bookId, chapterNumber).value
  );
  const groups = groupAnnotationsByVerseRange(chapterAnnotations);
  const otherPeoplePresent = annotationListHasOtherAuthors(
    chapterAnnotations,
    login.userId.value
  );
  const pending = annotations.pendingCountForChapter(bookId, chapterNumber);

  return (
    <DiscoverSection title={title} className="sb-annotations-section">
      {overrideBanner}
      {pending > 0 ? (
        <p className="sb-annotations-pending-sync">
          {t(
            pending === 1
              ? "annotations-pending-sync"
              : "annotations-pending-sync-plural",
            {
              defaultValue:
                pending === 1
                  ? "{{count}} change waiting to sync"
                  : "{{count}} changes waiting to sync",
              count: pending,
            }
          )}
        </p>
      ) : null}
      {groups.length === 0 ? (
        <EmptyState className="sb-discover-empty">
          {t("discover-annotations-empty", {
            defaultValue: "You don't have any notes for this chapter.",
          })}{" "}
          <button
            type="button"
            className="sb-discover-empty-action"
            onClick={() => void annotations.createNewAnnotation()}
          >
            {t("discover-annotations-empty-create", {
              defaultValue: "Create a note",
            })}
          </button>
        </EmptyState>
      ) : (
        <div className="sb-annotation-groups">
          {groups.map((group) => {
            const groupKey = annotationGroupKey(group);
            const groupHighlight =
              highlight.value?.groupKey === groupKey ? highlight.value : null;
            return (
              <AnnotationGroupSection
                key={groupKey}
                id={groupElementId(groupKey)}
                group={group}
                ownAnnotations={ownAnnotations}
                annotations={annotations}
                modals={modals}
                toast={toast}
                login={login}
                bibleData={bibleData}
                tabs={tabs}
                panes={panes}
                onReferenceClick={onReferenceClick}
                otherPeoplePresent={otherPeoplePresent}
                highlighted={
                  !!groupHighlight && groupHighlight.threadId === null
                }
                highlightedThreadId={groupHighlight?.threadId}
                threadElementId={threadElementId}
                onNoteOpened={onNoteOpened}
              />
            );
          })}
        </div>
      )}
    </DiscoverSection>
  );
}

/**
 * The notes of the Custom Branding being viewed, apart from the user's own
 * and their friends'. They read as written by the branding, and can't be
 * replied to. Its team can edit and delete them. Shows nothing when there's
 * no branding with notes on this chapter.
 */
export function BrandingAnnotationsSection(props: {
  tab: ReaderTab;
  annotations: AnnotationsManager;
  modals: ModalManager;
  toast: SeedBibleState["app"]["toast"];
  login: LoginManager;
  bibleData: BibleDataManager;
  tabs: TabsManager;
  panes: PanesManager;
  onReferenceClick?: (ref: VerseRef) => void;
  /** See `AnnotationsSection`. */
  onNoteOpened?: () => void;
}) {
  const { tab, annotations } = props;
  const { t } = useI18n();
  const branding = annotations.activeBranding.value;
  const bookId = tab.readingState.bookId.value;
  const chapterNumber = tab.readingState.chapterNumber.value;
  if (!branding || !bookId || !chapterNumber) {
    return null;
  }
  const notes = annotations.brandingAnnotationsForChapter(
    bookId,
    chapterNumber
  );
  if (notes.length === 0) {
    return null;
  }
  const editable = annotations.canEditBrandingNotes(branding.recordName)
    ? new Set(notes)
    : new Set<Annotation>();

  return (
    <DiscoverSection
      title={t("branding-notes", {
        name: branding.name,
        defaultValue: "Notes from {{name}}",
      })}
      className="sb-annotations-section"
    >
      <div className="sb-annotation-groups">
        {groupAnnotationsByVerseRange(notes).map((group) => {
          const groupKey = `${group.startVerseNumber ?? "chapter"}-${
            group.endVerseNumber ?? "chapter"
          }`;
          return (
            <AnnotationGroupSection
              key={groupKey}
              id={`sb-branding-annotation-group-${tab.id}-${groupKey}`}
              group={group}
              ownAnnotations={editable}
              annotations={annotations}
              modals={props.modals}
              toast={props.toast}
              login={props.login}
              bibleData={props.bibleData}
              tabs={props.tabs}
              panes={props.panes}
              onReferenceClick={props.onReferenceClick}
              onNoteOpened={props.onNoteOpened}
              threadElementId={(threadId) =>
                `sb-branding-annotation-thread-${tab.id}-${threadId}`
              }
              branding={branding}
            />
          );
        })}
      </div>
    </DiscoverSection>
  );
}

/**
 * Opens the delete-annotation confirmation modal, naming the verses it's on
 * (`reference`, e.g. "Genesis 3:3-5"). A note with replies says how many it
 * has, and that they'll still be shown.
 */
export function openDeleteAnnotationConfirm(
  modals: ModalManager,
  annotations: AnnotationsManager,
  annotation: Annotation,
  reference: string,
  toast: SeedBibleState["app"]["toast"],
  options: {
    /** How many replies the note has, from anyone. */
    replyCount?: number;
    /**
     * Replaces the plain delete, for a caller that keeps its own list of
     * annotations to update.
     */
    erase?: () => Promise<void>;
  } = {}
) {
  const {
    replyCount = 0,
    erase = () => annotations.deleteAnnotationAndRefresh(annotation),
  } = options;
  openConfirmDeleteModal(modals, {
    id: `delete-annotation-confirm-${annotation.id}`,
    title: {
      key: "delete-annotation-confirm-title",
      defaultValue: "Delete annotation?",
    },
    message: (t) =>
      replyCount > 0
        ? t("delete-annotation-with-replies-confirm-message", {
            reference,
            count: replyCount,
            defaultValue_one:
              "Delete the annotation on {{reference}}? Its {{count}} reply will still be shown. This can't be undone.",
            defaultValue_other:
              "Delete the annotation on {{reference}}? Its {{count}} replies will still be shown. This can't be undone.",
          })
        : t("delete-annotation-on-confirm-message", {
            reference,
            defaultValue:
              "Delete the annotation on {{reference}}? This can't be undone.",
          }),
    onConfirm: erase,
    failedMessage: (t) =>
      t("delete-annotation-failed", {
        defaultValue: "Couldn't delete the annotation.",
      }),
    toast,
    focusFirstButton: true,
  });
}
