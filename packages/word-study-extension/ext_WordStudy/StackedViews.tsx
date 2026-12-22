import { useI18n } from "seed-bible/i18n";
import type { VerseRef } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { ConcordanceView } from "./ConcordanceView";
import { LexiconCard } from "./LexiconCard";
import type { WordStudyProvider } from "./provider";
import { parseStrongsId } from "./strongs";
import type { StackedView, ViewStack } from "./viewStack";
import type { VersePreviews } from "./versePreviews";

/** The pane header's title while a view is open: "Lexicon", or "Concordance" and the word's number. */
export function StackedViewTitle(props: { view: StackedView }) {
  const { view } = props;
  const { t } = useI18n("word-study-extension");

  if (view.kind === "lexicon") {
    return (
      <div className="sb-word-study-title-row">
        <span className="sb-word-study-title">
          {t("lexicon", { defaultValue: "Lexicon" })}
        </span>
      </div>
    );
  }
  return (
    <div className="sb-word-study-title-row">
      <span className="sb-word-study-title">
        {t("concordance", { defaultValue: "Concordance" })}
      </span>
      <span className="sb-word-study-reference">
        {parseStrongsId(view.strongsId)?.entryId ?? view.strongsId}
      </span>
    </div>
  );
}

export interface StackedViewBodyProps {
  provider: WordStudyProvider;
  views: ViewStack;
  previews: VersePreviews;
  onReferenceClick: (ref: VerseRef) => void;
}

/** The view last opened over a pane's content, or nothing when none is. */
export function StackedViewBody(props: StackedViewBodyProps) {
  const { provider, views, previews, onReferenceClick } = props;
  const stack = views.stack.value;
  const view = stack[stack.length - 1];
  if (!view) {
    return null;
  }

  // Keyed by depth too, so opening the same view twice in a row still starts
  // fresh, scrolled to the top.
  const key = `${stack.length}-${view.kind}-${view.strongsId}`;
  return (
    <div className="sb-word-study-scroll" key={key}>
      {view.kind === "lexicon" ? (
        <LexiconCard
          provider={provider}
          strongsId={view.strongsId}
          onOpenStrongs={(strongsId) => views.openLexicon(strongsId)}
          onOpenConcordance={(strongsId) => views.openConcordance(strongsId)}
          onReferenceClick={onReferenceClick}
        />
      ) : (
        <ConcordanceView
          provider={provider}
          strongsId={view.strongsId}
          previews={previews}
          onReferenceClick={onReferenceClick}
        />
      )}
    </div>
  );
}
