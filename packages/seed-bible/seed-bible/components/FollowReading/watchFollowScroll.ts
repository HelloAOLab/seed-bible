import { effect } from "@preact/signals";
import type { BibleReadingSession } from "../../managers/SessionsManager";
import type { BibleReadingState } from "../../managers/BibleReadingManager";
import { alignVerseToReaderTop } from "../BibleReader/readerViewport";

/**
 * Carries out the session's `followScroll` requests on `scroller`, and returns
 * a function that stops. A new token is a new request, so resuming follow
 * jumps back even when the verse number hasn't changed. Chapter content is
 * watched too: a request that arrives before its chapter has loaded has to run
 * once the verses exist, and must not run on any other chapter.
 */
export function watchFollowScroll(
  session: BibleReadingSession,
  readingState: BibleReadingState,
  scroller: HTMLElement
): () => void {
  let frame = 0;
  let handledToken = 0;
  const dispose = effect(() => {
    const request = session.followScroll.value;
    const chapter = readingState.chapterData.value;
    cancelAnimationFrame(frame);
    if (
      !request ||
      request.token === handledToken ||
      chapter?.book.id !== request.bookId ||
      chapter.chapter.number !== request.chapterNumber
    ) {
      return;
    }

    const finish = () => {
      handledToken = request.token;
      session.completeFollowScroll(request.token);
    };
    // Some translations leave out verses others have, such as Acts 8:37.
    const hasVerse = chapter.chapter.content.some(
      (item) => item.type === "verse" && item.number === request.verse
    );
    if (!hasVerse) {
      finish();
      return;
    }

    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = 0;
        const verse = scroller.querySelector(
          `.sb-verse[data-verse-number="${request.verse}"]`
        );
        if (verse instanceof HTMLElement) {
          alignVerseToReaderTop(verse, scroller);
          finish();
        }
      });
    });
  });

  return () => {
    cancelAnimationFrame(frame);
    dispose();
  };
}
