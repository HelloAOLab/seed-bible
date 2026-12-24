import { Fragment } from "preact";
import type { ReadonlySignal } from "@preact/signals";
import type { ChapterVerse } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { AppSettings } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import {
  isLineBreakPart,
  splitVerseIntoSegments,
} from "@packages/seed-bible/seed-bible/managers/VerseSegments";
import { Skeleton, SkeletonContainer } from "seed-bible/components";
import { useI18n } from "seed-bible/i18n";
import type { ReferenceVerseText } from "./interfaces";
import { textRuns } from "./verseText";
import type { TextRun } from "./verseText";

/** Where a reference's text is: still loading, missing, or here. */
export type ReferenceText =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; verses: ReferenceVerseText[] };

/** A reference's text as one line, shown under it in a list. */
export function ReferencePreview(props: { text: ReferenceText }) {
  const { text } = props;
  if (text.status === "loading") {
    return (
      <span className="sb-references-row-preview">
        <Skeleton shape="line" width="70%" />
      </span>
    );
  }
  if (text.status === "unavailable") {
    return null;
  }
  return (
    <span className="sb-references-row-preview">
      {text.verses.map((verse) => verse.text).join(" ")}
    </span>
  );
}

interface TextLine {
  /** How far a line of poetry is indented; null for prose, which runs on. */
  indentLevel: number | null;
  runs: TextRun[];
}

/** A verse as the lines the reader breaks it into. */
function verseLines(content: ChapterVerse["content"]): TextLine[] {
  return splitVerseIntoSegments(content).flatMap((segment): TextLine[] => {
    if (segment.type === "poetry") {
      return (
        segment.lines
          .map((line) => ({
            indentLevel: line.indentLevel,
            runs: textRuns(line.parts),
          }))
          // A line can hold nothing but a footnote marker, which isn't shown.
          .filter((line) => line.runs.length > 0)
      );
    }

    const proseLines: ChapterVerse["content"][] = [[]];
    for (const part of segment.parts) {
      if (isLineBreakPart(part)) {
        proseLines.push([]);
      } else {
        proseLines[proseLines.length - 1]!.push(part);
      }
    }
    const lines = proseLines.map((parts) => ({
      indentLevel: null,
      runs: textRuns(parts),
    }));
    // Some translations put a line break or a footnote ahead of a verse's
    // first word, which would leave a blank line on top. A break at the end
    // stays: it's what starts the next verse on a new line.
    const firstWithText = lines.findIndex((line) => line.runs.length > 0);
    return firstWithText === -1 ? [] : lines.slice(firstWithText);
  });
}

/**
 * The indent every line of a passage shares, which is 0 as soon as any of it
 * is prose. The reader indents poetry to set it apart from the prose around
 * it; a passage that is all poetry has none, so there the shared indent would
 * only look like uneven padding.
 */
function sharedIndent(lines: TextLine[]): number {
  return Math.min(...lines.map((line) => line.indentLevel ?? 0));
}

function VerseText(props: {
  number: number;
  lines: TextLine[];
  /** Taken off every poetry line's indent. */
  outdent: number;
  isNumbered: boolean;
  showRedLettering: boolean;
}) {
  const { number, lines, outdent, isNumbered, showRedLettering } = props;

  return (
    <>
      {lines.map((line, lineIndex) => {
        const lineContent = (
          <>
            {isNumbered && lineIndex === 0 && (
              <span className="sb-references-verse-number">{number}</span>
            )}
            {line.runs.map((run, runIndex) =>
              run.wordsOfJesus && showRedLettering ? (
                <span key={runIndex} className="sb-words-of-jesus">
                  {run.text}
                </span>
              ) : (
                run.text
              )
            )}
          </>
        );

        if (line.indentLevel !== null) {
          return (
            <span
              key={lineIndex}
              className="sb-references-poem-line"
              style={{
                "--sb-references-poem-level": line.indentLevel - outdent,
              }}
            >
              {lineContent}
            </span>
          );
        }
        return (
          <Fragment key={lineIndex}>
            {lines[lineIndex - 1]?.indentLevel === null && <br />}
            {lineContent}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * A reference's full text, laid out as the reader lays it out: poetry in
 * indented lines, paragraph breaks kept, and Jesus' words in red when the
 * reader has that on. Numbered by verse when it spans several.
 */
export function ReferenceBody(props: {
  text: ReferenceText;
  settings: ReadonlySignal<AppSettings>;
  /** Added to the text's paragraph, for a surface that styles it its own way. */
  className?: string;
}) {
  const { text, settings, className } = props;
  const { t } = useI18n("ext_references");

  if (text.status === "loading") {
    return (
      <SkeletonContainer
        label={t("loading-references", { defaultValue: "Loading verse text" })}
        className="sb-references-text-placeholder"
      >
        <Skeleton shape="line" width="100%" />
        <Skeleton shape="line" width="100%" />
        <Skeleton shape="line" width="60%" />
      </SkeletonContainer>
    );
  }

  if (text.status === "unavailable") {
    return (
      <p className="sb-references-note">
        {t("text-unavailable", { defaultValue: "Verse text unavailable." })}
      </p>
    );
  }

  const isNumbered = text.verses.length > 1;
  const { showRedLettering } = settings.value.scriptureElements;
  const linesByVerse = text.verses.map((verse) => verseLines(verse.content));
  const outdent = sharedIndent(linesByVerse.flat());
  const classNames = [
    "sb-references-text",
    isNumbered && outdent > 0 ? "sb-references-text--numbered-poem" : "",
    className,
  ];
  return (
    <p className={classNames.filter(Boolean).join(" ")} dir="auto">
      {text.verses.map((verse, verseIndex) => (
        <Fragment key={verse.number}>
          {verse.startsParagraph && (
            <span className="sb-references-paragraph-break" />
          )}
          <VerseText
            number={verse.number}
            lines={linesByVerse[verseIndex]!}
            outdent={outdent}
            isNumbered={isNumbered}
            showRedLettering={showRedLettering}
          />
          {verseIndex < text.verses.length - 1 ? " " : ""}
        </Fragment>
      ))}
    </p>
  );
}
