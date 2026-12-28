import "./Welcome.inline.css";
import "../visuallyHidden.inline.css";
import {
  useSignal,
  useSignalEffect,
  type ReadonlySignal,
} from "@preact/signals";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { LoginManager } from "../../managers/LoginManager";
import { trimmedOrNull } from "../../managers/Utils";
import type {
  TodayManager,
  TodayPassageTarget,
} from "../../managers/TodayManager";
import { BrandLogo } from "../BrandAbout/BrandLogo";
import { Button } from "../Button/Button";
import { quietStage, wakeQuiet } from "../QuietMode/quietModeState";
import type { SeedBibleCustomization } from "../../managers/CustomizationsManager";

const HIDE_BAR_ATTRIBUTE = "data-sb-welcome-bar-hidden";
/** Matches `--sb-duration-base`, which the message fades out over. */
const LEAVE_MS = 200;
let isPageLoad = true;

/** What a reader with no history sees on Today: one verse, and one main button. */
export const Welcome = (props: {
  today: TodayManager;
  login: Pick<LoginManager, "userId" | "profile" | "cachedProfile">;
  /** The active Custom Branding, whose logo sits above the verse for guests. */
  customization: ReadonlySignal<SeedBibleCustomization | null>;
  /** That Custom Branding's logo for the theme on screen, if it has one. */
  customizationLogoUrl: ReadonlySignal<string | null>;
  isMobile: ReadonlySignal<boolean>;
  onOpenPassage: (target: TodayPassageTarget) => void;
  onTakeTour: () => void;
}) => {
  const {
    bookNames,
    lastTranslationBooks,
    getVerseText,
    lastTranslationId,
    getDefaultTranslation,
  } = props.today;
  // The cached profile is what the sidebar can already show while the account
  // record is still loading. Prefer a real name from either, so the greeting
  // doesn't stay on "Welcome!" until that request finishes — and doesn't stay
  // there if the record arrives with a blank name while the cache has one.
  // Trim first: `??` treats "" and whitespace as a real name and would skip
  // the cache.
  const username =
    trimmedOrNull(props.login.profile.value?.name) ??
    trimmedOrNull(props.login.cachedProfile?.value?.name);
  const { t } = useI18n();
  const greeting = username
    ? t("personal-greeting", {
        name: username,
        defaultValue: "Welcome {{name}}",
      })
    : t("anonymous-greeting", { defaultValue: "Welcome!" });

  const welcomeVerse = useSignal("");

  const johnBookName = bookNames.value.get("JHN");
  const firstBook = lastTranslationBooks.value?.books[0];
  // John is the usual welcome passage; translations that lack it (an Old
  // Testament-only translation, say) fall back to the translation's own
  // first book (typically Genesis). Both stay `undefined` until book data
  // loads, rather than guessing, so nothing below renders the wrong book.
  const welcomeBookId = johnBookName !== undefined ? "JHN" : firstBook?.id;
  const welcomeBookName = johnBookName ?? firstBook?.name;
  // True only once the book is known *and* its opening verse has come back, so
  // the verse and its reference fade in together.
  const passageReady =
    welcomeBookName !== undefined && welcomeVerse.value.length > 0;

  // The logo is for guests only. `mounted` keeps it out of the server render
  // and the client's hydration pass, which can't know who is signed in.
  const mounted = useSignal(false);
  useLayoutEffect(() => {
    mounted.value = true;
  }, []);
  const showLogo = mounted.value && !props.login.userId.value;
  const customization = props.customization.value;
  const customizationLogoUrl = props.customizationLogoUrl.value;

  useEffect(() => {
    if (welcomeBookId === undefined) {
      return;
    }

    let isActive = true;

    const translationId =
      lastTranslationId.value ?? getDefaultTranslation() ?? "";
    // The table only covers John 1:1 -- once the target has fallen back to a
    // different book, it no longer applies.
    const mappedVerse =
      welcomeBookId === "JHN" ? WELCOME_VERSE_MAP[translationId] : undefined;

    // The table is the common case and needs no network round trip; the API
    // is only a fallback for a translation the table has not been given yet.
    if (mappedVerse !== undefined) {
      welcomeVerse.value = mappedVerse;
    } else {
      void getVerseText(translationId, welcomeBookId, 1, 1).then(
        (rawVerseText) => {
          if (isActive) {
            welcomeVerse.value = rawVerseText ?? "";
          }
        }
      );
    }

    return () => {
      isActive = false;
    };
  }, [lastTranslationId.value, welcomeBookId]);

  // The bottom bar is away until the reader asks for it. Once it has faded away
  // unused, the link comes back in its place.
  const barShown = useSignal(false);
  useSignalEffect(() => {
    if (quietStage.value === "hidden") {
      barShown.value = false;
    }
  });

  // The bar lives outside Today, so it's hidden from the page's root element.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (barShown.value) {
      wakeQuiet();
      root.removeAttribute(HIDE_BAR_ATTRIBUTE);
      return;
    }
    root.setAttribute(HIDE_BAR_ATTRIBUTE, isPageLoad ? "instant" : "");
    isPageLoad = false;
    return () => {
      root.removeAttribute(HIDE_BAR_ATTRIBUTE);
    };
  }, [barShown.value]);

  const leaving = useSignal(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(
    () => () => {
      clearTimeout(leaveTimer.current);
      // The next screen starts with everything showing.
      wakeQuiet();
    },
    []
  );

  /** Fades the message out, then goes. */
  const leave = (go: () => void) => {
    if (leaving.value) {
      return;
    }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      go();
      return;
    }
    leaving.value = true;
    leaveTimer.current = setTimeout(() => {
      go();
      leaving.value = false;
    }, LEAVE_MS);
  };

  const passage = `sb-today-welcome-screen-passage${passageReady ? " sb-today-welcome-screen-passage-visible" : ""}`;
  return (
    <div
      className={`sb-today-welcome-screen${mounted.value ? "" : " sb-today-welcome-screen-starting"}${leaving.value ? " sb-today-welcome-screen-leaving" : ""}`}
    >
      <div className="sb-today-welcome-screen-message">
        {showLogo && customization && customizationLogoUrl && (
          <BrandLogo
            customization={customization}
            logoUrl={customizationLogoUrl}
            isMobile={props.isMobile.value}
            className="sb-today-welcome-screen-logo"
          />
        )}
        <h1 className="sb-visually-hidden">{greeting}</h1>
        <div className={`sb-today-welcome-screen-verse ${passage}`}>
          {welcomeVerse.value}
        </div>
        <div className={`sb-today-welcome-screen-reference ${passage}`}>
          {welcomeBookName ? `— ${welcomeBookName} 1:1` : ""}
        </div>
        <Button
          variant="primary"
          size="lg"
          icon="arrow_right_alt"
          iconPosition="end"
          className="sb-today-welcome-screen-read"
          disabled={welcomeBookId === undefined}
          onClick={() => {
            if (welcomeBookId === undefined) {
              return;
            }
            // `onOpenPassage` falls back to the default translation when unset.
            leave(() =>
              props.onOpenPassage({
                bookId: welcomeBookId,
                chapter: 1,
                translationId: lastTranslationId.value,
              })
            );
          }}
        >
          {welcomeBookName !== undefined
            ? t("read-book-chapter-button", {
                defaultValue: "Read {{bookName}} {{chapterNumber}}",
                bookName: welcomeBookName,
                chapterNumber: 1,
              })
            : t("read-the-bible", { defaultValue: "Read the Bible" })}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="sb-today-welcome-screen-link sb-today-welcome-screen-tour"
          onClick={() => leave(props.onTakeTour)}
        >
          {t("take-a-quick-tour", { defaultValue: "Take a quick tour" })}
        </Button>
      </div>
      <div className="sb-today-welcome-screen-footer">
        <Button
          variant="ghost"
          size="sm"
          className={`sb-today-welcome-screen-link sb-today-welcome-screen-show-nav${barShown.value ? " sb-today-welcome-screen-nav-shown" : ""}`}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") {
              barShown.value = true;
            }
          }}
          // Touch and the keyboard have no hover.
          onClick={() => {
            barShown.value = true;
          }}
        >
          {t("show-navigation", { defaultValue: "Show navigation" })}
        </Button>
      </div>
    </div>
  );
};

/**
 * Maps a `translationId` to its pre-highlighted John 1:1 text.
 *
 * Keyed by exactly the unique translation IDs declared in
 * `DEFAULT_TRANSLATIONS_BY_LANGUAGE` (`BibleReadingManager`). Each value is the
 * verse text from the Free Use Bible API (helloao) with `…` tags
 * wrapped around the two semantic anchors of the verse:
 *   - the word for "beginning" (e.g. "principio", "commencement"), and
 *   - the clause "the Word was God" (e.g. "el Verbo era Dios").
 */
type WelcomeVerseMap = Record<string, string>;

const WELCOME_VERSE_MAP: WelcomeVerseMap = {
  // English — AAB (Ancients Accessible Bible)
  AAB: "In the beginning was the Word, and the Word was with God, and the Word was God.",
  // Amharic — amh_amh
  amh_amh: "በመጀመሪያው ቃል ነበረ፥ ቃልም በእግዚአብሔር ዘንድ ነበረ፥ ቃልም እግዚአብሔር ነበረ።",
  // Arabic — ARBNAV (New Arabic Version)
  ARBNAV:
    "فِي الْبَدْءِ كَانَ الْكَلِمَةُ، وَالْكَلِمَةُ كَانَ عِنْدَ اللهِ. وَكَانَ الْكَلِمَةُ اللهُ.",
  // Bengali — ben_ocv
  ben_ocv:
    "আদিতে বাক্য ছিলেন, সেই বাক্য ঈশ্বরের সঙ্গে ছিলেন এবং বাক্যই ঈশ্বর ছিলেন।",
  // Spanish — spa_onbv (Open Nueva Biblia Viva)
  spa_onbv:
    "Antes que nada existiera, ya existía la Palabra, y la Palabra estaba con Dios porque aquel que es la Palabra era Dios.",
  // Persian — pes_opcb
  pes_opcb: "در آغاز کلمه بود، کلمه با خدا بود، و کلمه، خدا بود.",
  // French — fra_ncl (néo-Crampon Libre)
  fra_ncl:
    "Au commencement était le Verbe, et le Verbe était en Dieu, et le Verbe était Dieu.",
  // Hindi — hin_cvb
  hin_cvb: "आदि में वचन था, वचन परमेश्वर के साथ था और वचन परमेश्वर था.",
  // Indonesian — ind_ayt
  ind_ayt:
    "Pada mulanya adalah Firman, Firman itu bersama-sama dengan Allah dan Firman itu adalah Allah.",
  // Japanese — jpn_loc
  jpn_loc:
    "初めに、ことばがあった。ことばは神とともにあった。ことばは神であった。",
  // Korean — kor_old
  kor_old:
    "태초에 말씀이 계시니라 이 말씀이 하나님과 함께 계셨으니 이 말씀은 곧 하나님이시니라",
  // Nepali — npi_ncb
  npi_ncb:
    "आदिमा वचन हुनुहुन्थ्यो र वचन परमेश्‍वरसँग हुनुहुन्थ्यो। अनि वचन परमेश्‍वर हुनुहुन्थ्यो।",
  // Portuguese — por_onbv (Open Nova Bíblia Viva)
  por_onbv:
    "No princípio era aquele que é a Palavra, e ele estava com Deus e era Deus.",
  // Russian — rus_syn (Synodal)
  rus_syn: "В начале было Слово, и Слово было у Бога, и Слово было Бог.",
  // Swahili — swh_onmm
  swh_onmm:
    "Hapo mwanzo alikuwako Neno, naye huyo Neno alikuwa pamoja na Mungu, naye Neno alikuwa Mungu.",
  // Turkish — tur_ytc
  tur_ytc:
    "Başlangıçta Söz vardı ve Söz Tanrı'yla birlikteydi ve Söz Tanrı’ydı.",
  // Uyghur — uig_ara
  uig_ara:
    "مۇقەددەمدە «كالام» بار ئىدى؛ كالام خۇدا بىلەن بىللە ئىدى ھەم كالام خۇدا ئىدى.",
  // Ukrainian — ukr_ufb
  ukr_ufb: "У починї було Слово, й Слово було в Бога, й Бог було Слово.",
  // Urdu — urd_oucv
  urd_oucv:
    "اِبتدا میں کلام تھا اَور کلام خُدا کے ساتھ تھا اَور کلام خُدا ہی تھا۔",
  // Vietnamese — vie_vcb
  vie_vcb:
    "Ban đầu có Ngôi Lời, Ngôi Lời ở với Đức Chúa Trời, và Ngôi Lời là Đức Chúa Trời.",
  // Chinese (Mandarin) — cmn_cbt
  cmn_cbt: "太初，道已經存在，道與上帝同在，道就是上帝。",
};
