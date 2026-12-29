import "./VerseImageEditor.css";
import type { ComponentChildren } from "preact";
import { signal, useSignal } from "@preact/signals";
import { useEffect, useId, useMemo, useRef } from "preact/hooks";
import { toShareableUrl } from "../../app/publicLinks";
import { translateTitle } from "../../app/utils";
import { useI18n } from "../../i18n/I18nManager";
import type { ModalManager } from "../../managers/ModalManager";
import type { AppState } from "../../managers/SeedBibleStateManager";
import {
  MAX_RECENT_GALLERY_PHOTOS,
  mergeGalleryPhotos,
  type GalleryPhoto as SavedPhoto,
  type PhotoLibrary,
} from "../../managers/UserGalleryManager";
import { Button } from "../Button/Button";
// Not LazyColorPicker: the editor is itself loaded on demand, and this way a
// picker that fails to load is reported along with it, and can be retried.
import { ColorPicker } from "../ColorPicker/ColorPicker";
import { FilterPills } from "../FilterPills/FilterPills";
import { MaterialIcon } from "../icons";
import { SettingRow } from "../SettingRow/SettingRow";
import { Spinner } from "../Spinner/Spinner";
import { Switch } from "../Switch/Switch";
import { DeletePhotoButton } from "../DeletePhotoModal/DeletePhotoModal";
import { PrivatePhotosFailed } from "../UserPhoto/PrivatePhotosFailed";
import { NOT_RECORDED_CLASS, UserPhoto } from "../UserPhoto/UserPhoto";
import { useOnAccountChange } from "../UserPhoto/useOnAccountChange";
import {
  drawVerseImage,
  loadVerseImageFonts,
  VERSE_IMAGE_FONTS,
  type VerseImageBackground,
} from "./drawVerseImage";
import {
  COLOR_BACKGROUNDS,
  GALLERY_PHOTOS,
  type ColorBackground,
  type GalleryPhoto,
} from "./verseImageBackgrounds";
import {
  canCopyImages,
  canShareImages,
  canvasToFile,
  copyImage,
  loadPhoto,
  loadUploadedPhoto,
  photoToSave,
  saveImage,
  shareImage,
} from "./verseImageFiles";
import {
  dimStrength,
  type VerseImageAlign,
  type VerseImagePassage,
  type VerseImageShape,
  type VerseImageTextSize,
  type VerseImageTone,
} from "./verseImageLayout";
import { hexToRgb } from "../ColorPicker/color";

/**
 * Which swatch is picked: `photo:<id>`, `color:<id>`, `custom`, `upload`, or
 * `saved:<id>` for one of the person's saved photos.
 */
type BackgroundChoice = string;

/** How long after a change the finished image is prepared, ready to share. */
const PREPARE_DELAY_MS = 300;
/** Past this, the image is made with whatever font the browser has. */
const FONT_TIMEOUT_MS = 4000;

const photoChoice = (photo: GalleryPhoto) => `photo:${photo.id}`;
const colorChoice = (color: ColorBackground) => `color:${color.id}`;
const savedChoice = (photo: Pick<SavedPhoto, "id">) => `saved:${photo.id}`;

/** The text color that needs the least help to be read on a plain color. */
function toneForColor(hex: string): VerseImageTone {
  const rgb = hexToRgb(hex);
  if (!rgb) return "light";
  return dimStrength([[rgb]], "light") <= dimStrength([[rgb]], "dark")
    ? "light"
    : "dark";
}

function Section(props: { title: string; children: ComponentChildren }) {
  const id = useId();
  return (
    <section className="sb-verse-image-section" aria-labelledby={id}>
      <h3 id={id} className="sb-verse-image-section-title">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/**
 * What the person has chosen so far. Apart from the editor because the dialog
 * and the bottom sheet each make their own: narrowing the window swaps one for
 * the other, and the design has to outlast that.
 */
export function createVerseImageDesign() {
  const [color] = COLOR_BACKGROUNDS;
  return {
    shape: signal<VerseImageShape>("square"),
    fontId: signal(VERSE_IMAGE_FONTS[0]!.id),
    textSize: signal<VerseImageTextSize>("medium"),
    align: signal<VerseImageAlign>("center"),
    tone: signal<VerseImageTone>("light"),
    /** Whether the text color was picked by hand, not set by a background. */
    tonePicked: false,
    showSite: signal(true),
    customColor: signal("#4a5a8a"),
    // A color until the first photo has loaded, so there's always a preview.
    background: signal<VerseImageBackground>({
      kind: "color",
      colors: color!.colors,
    }),
    choice: signal<BackgroundChoice>(colorChoice(color!)),
    /** The photo being loaded, if any. */
    loadingChoice: signal<BackgroundChoice | null>(null),
    photoError: signal<string | null>(null),
    /** Counts what's been picked, so only the latest photo to load is used. */
    latestLoad: 0,
    /** Whether the first photo has been asked for. */
    started: false,
    savingPhoto: signal(false),
    /** The saved photo that was picked last, to mark as used at the end. */
    lastPicked: null as SavedPhoto | null,
  };
}

export type VerseImageDesign = ReturnType<typeof createVerseImageDesign>;

/** Sets a passage over a picture, to share, copy or download as an image. */
export function VerseImageEditor(props: {
  passage: VerseImagePassage;
  design: VerseImageDesign;
  app: Pick<AppState, "toast" | "isMobile">;
  /** The person's photos, offered while they're signed in. */
  library?: PhotoLibrary;
  /** Asks to delete one of them. Without it there's no delete button. */
  onDeletePhoto?: (photo: SavedPhoto) => void;
}) {
  const { passage, design, app, onDeletePhoto } = props;
  const library = props.library?.userId?.value ? props.library : undefined;
  const { t, language } = useI18n();

  const { shape, fontId, textSize, align, tone, showSite, customColor } =
    design;
  const { background, choice, loadingChoice, photoError, savingPhoto } = design;
  const tooLong = useSignal(false);
  const drawFailed = useSignal(false);
  const fontsLoaded = useSignal(0);
  const working = useSignal<"share" | "copy" | "save" | null>(null);
  /** The saved photo whose button takes over focus from the Save button. */
  const focusOn = useSignal<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const saveRowRef = useRef<HTMLDivElement>(null);
  const savedRowRef = useRef<HTMLDivElement>(null);
  const fontsReady = useRef<Promise<void>>(Promise.resolve());
  /** The finished image for the current design, once something asked for it. */
  const preparedFile = useRef<Promise<File> | null>(null);

  const font = VERSE_IMAGE_FONTS.find((item) => item.id === fontId.value)!;
  const siteName = useMemo(() => toShareableUrl(window.location.href).host, []);
  const [canShare, canCopy] = useMemo(
    () => [canShareImages(), canCopyImages()],
    []
  );

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const layout = drawVerseImage(canvas, {
        passage,
        shape: shape.peek(),
        textSize: textSize.peek(),
        align: align.peek(),
        tone: tone.peek(),
        font: VERSE_IMAGE_FONTS.find((item) => item.id === fontId.peek())!,
        background: background.peek(),
        siteMark: showSite.peek() ? siteName : null,
      });
      tooLong.value = !layout.fits;
      drawFailed.value = false;
    } catch (error) {
      console.error("Failed to draw the verse image.", error);
      drawFailed.value = true;
    }
  };

  const getFile = (): Promise<File> => {
    preparedFile.current ??= fontsReady.current.then(() => {
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("The image editor was closed.");
      // The font may have arrived after the preview was last drawn.
      draw();
      return canvasToFile(canvas, passage.fileName);
    });
    return preparedFile.current;
  };

  useEffect(() => {
    let current = true;
    const loaded = loadVerseImageFonts(font, passage)
      .catch((error) => {
        // Offline, say. The text is drawn in the device's own font instead.
        console.warn("Could not load the verse image's font.", error);
      })
      .then(() => {
        if (current) fontsLoaded.value++;
      });
    fontsReady.current = Promise.race([
      loaded,
      new Promise<void>((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS)),
    ]);
    return () => {
      current = false;
    };
  }, [font, passage]);

  useEffect(() => {
    draw();
    preparedFile.current = null;
    // Browsers only open the share sheet right after a tap, so the image is
    // made ahead of time rather than when Share is pressed.
    const timer = setTimeout(() => {
      getFile().catch(() => {
        // Pressing a button tries again, and reports it if it still fails.
        preparedFile.current = null;
      });
    }, PREPARE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [
    passage,
    shape.value,
    textSize.value,
    align.value,
    tone.value,
    fontId.value,
    background.value,
    showSite.value,
    fontsLoaded.value,
  ]);

  const usePhoto = async (
    next: BackgroundChoice,
    load: () => Promise<VerseImageBackground>,
    failedMessage: string
  ) => {
    const thisLoad = ++design.latestLoad;
    loadingChoice.value = next;
    photoError.value = null;
    try {
      const loaded = await load();
      if (thisLoad !== design.latestLoad) return;
      // Photos are dimmed for whichever text color is chosen, but a color
      // may have switched it to dark, and light is what suits most photos.
      if (!design.tonePicked) tone.value = "light";
      background.value = loaded;
      choice.value = next;
    } catch (error) {
      if (thisLoad !== design.latestLoad) return;
      console.error("Failed to load a verse image background.", error);
      photoError.value = failedMessage;
    }
    loadingChoice.value = null;
  };

  const photoFailedMessage = () =>
    t("verse-image-photo-failed", {
      defaultValue:
        "Couldn't load that photo. Check your connection and try again.",
    });

  const pickPhoto = (photo: GalleryPhoto) =>
    usePhoto(
      photoChoice(photo),
      () => loadPhoto(photo.url),
      photoFailedMessage()
    );

  const pickColor = (
    next: BackgroundChoice,
    colors: readonly [string, string],
    nextTone: VerseImageTone
  ) => {
    // Also drops a photo that's still loading, which would replace this.
    design.latestLoad++;
    loadingChoice.value = null;
    photoError.value = null;
    background.value = { kind: "color", colors };
    choice.value = next;
    tone.value = nextTone;
    design.tonePicked = false;
  };

  const handleUpload = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So picking the same file again still counts as a change.
    input.value = "";
    if (!file) return;
    void usePhoto(
      "upload",
      () => loadUploadedPhoto(file),
      t("verse-image-upload-failed", {
        defaultValue:
          "Couldn't open that file as a picture. Try a JPEG or PNG.",
      })
    );
  };

  const readPhoto = library?.readPhoto;
  const savedPhotos = readPhoto
    ? mergeGalleryPhotos(
        library?.privatePhotos?.value ?? [],
        library?.photos.value ?? []
      ).slice(0, MAX_RECENT_GALLERY_PHOTOS)
    : [];

  /** The person's own photo behind the text, if it can be saved and isn't. */
  const uploadToSave =
    library?.savePrivatePhoto &&
    choice.value === "upload" &&
    loadingChoice.value === null &&
    background.value.kind === "photo" &&
    background.value.image instanceof HTMLCanvasElement
      ? background.value.image
      : null;

  const pickSavedPhoto = (photo: SavedPhoto) => {
    if (!readPhoto) return;
    void usePhoto(
      savedChoice(photo),
      async () => {
        const loaded = await loadUploadedPhoto(await readPhoto(photo));
        design.lastPicked = photo;
        return loaded;
      },
      photoFailedMessage()
    );
  };

  const savePhoto = async () => {
    const shown = background.peek();
    const hadFocus = saveRowRef.current?.contains(document.activeElement);
    const owner = library?.userId?.peek();
    if (!uploadToSave || !library?.savePrivatePhoto || savingPhoto.peek()) {
      return;
    }
    savingPhoto.value = true;
    try {
      const { file, thumbnail } = await photoToSave(uploadToSave);
      const saved = await library.savePrivatePhoto(file, thumbnail);
      if (library.userId?.peek() !== owner) return;
      // Unless another background was picked meanwhile.
      if (background.peek() === shown) {
        choice.value = savedChoice(saved);
        if (hadFocus) focusOn.value = saved.id;
      }
      app.toast(
        t("verse-image-photo-saved", { defaultValue: "Saved to your images" })
      );
    } catch (error) {
      console.error("Failed to save the photo.", error);
      app.toast(
        t("verse-image-photo-save-failed", {
          defaultValue: "Couldn't save your photo.",
        })
      );
    } finally {
      savingPhoto.value = false;
    }
  };

  useEffect(() => {
    const target = focusOn.value;
    if (!target) return;
    focusOn.value = null;
    // Only if focus was lost with the Save button, not moved by the person.
    if (saveRowRef.current || document.activeElement !== document.body) return;
    const buttons = savedRowRef.current?.querySelectorAll("button") ?? [];
    [...buttons].find((item) => item.dataset.photoId === target)?.focus();
  }, [focusOn.value]);

  useEffect(() => {
    void library?.syncPrivatePhotos?.();
  }, [library]);

  useOnAccountChange(props.library?.userId, () => {
    // The next person mustn't see a photo from the last one's account.
    const isSaved = (value: BackgroundChoice | null) =>
      value?.startsWith(savedChoice({ id: "" }));
    if (!isSaved(choice.peek()) && !isSaved(loadingChoice.peek())) return;
    design.lastPicked = null;
    const [color] = COLOR_BACKGROUNDS;
    pickColor(colorChoice(color!), color!.colors, color!.tone);
  });

  useEffect(
    () => () => {
      // At the end, so that the photos don't trade places while in use.
      if (design.lastPicked) {
        void props.library?.markPhotoUsed?.(design.lastPicked);
      }
      design.lastPicked = null;
    },
    []
  );

  useEffect(() => {
    if (design.started) return;
    design.started = true;
    void pickPhoto(GALLERY_PHOTOS[0]!);
  }, []);

  const run = async (
    action: "share" | "copy" | "save",
    perform: () => Promise<string | null>,
    failedMessage: string
  ) => {
    if (working.peek()) return;
    working.value = action;
    try {
      const message = await perform();
      if (message) app.toast(message);
    } catch (error) {
      console.error(`Failed to ${action} the verse image.`, error);
      preparedFile.current = null;
      app.toast(failedMessage);
    } finally {
      working.value = null;
    }
  };

  const downloadedMessage = () =>
    t("verse-image-downloaded", { defaultValue: "Image downloaded" });

  const handleShare = () =>
    run(
      "share",
      async () =>
        (await shareImage(await getFile())) === "downloaded"
          ? t("verse-image-share-downloaded", {
              defaultValue:
                "Sharing didn't work, so the image was downloaded instead.",
            })
          : null,
      t("verse-image-share-failed", {
        defaultValue: "Couldn't share the image.",
      })
    );

  const handleCopy = () =>
    run(
      "copy",
      async () => {
        await copyImage(getFile());
        return t("verse-image-copied", { defaultValue: "Image copied" });
      },
      t("verse-image-copy-failed", {
        defaultValue: "Couldn't copy the image. Try downloading it.",
      })
    );

  const handleSave = () =>
    run(
      "save",
      async () => {
        const outcome = await saveImage(await getFile());
        if (outcome === "downloaded") return downloadedMessage();
        return outcome === "saved"
          ? t("verse-image-saved-documents", {
              defaultValue: "Saved to your Documents folder",
            })
          : null;
      },
      t("verse-image-save-failed", {
        defaultValue: "Couldn't save the image.",
      })
    );

  const buttonSize = app.isMobile.value ? "sm" : "md";
  const picked = loadingChoice.value ?? choice.value;
  const unavailable =
    tooLong.value || drawFailed.value || loadingChoice.value !== null;
  const swatchProps = (value: BackgroundChoice, label: string) => ({
    type: "button" as const,
    "aria-label": label,
    "aria-pressed": picked === value,
    title: label,
  });

  return (
    <div className="sb-verse-image">
      <div className="sb-verse-image-main">
        <div className="sb-verse-image-preview">
          <canvas
            ref={canvasRef}
            className={`sb-verse-image-canvas ${NOT_RECORDED_CLASS}`}
            role="img"
            aria-label={t("verse-image-preview", {
              defaultValue: "Preview of the image: {{reference}}",
              reference: passage.reference,
            })}
          />
          {loadingChoice.value !== null && (
            <Spinner className="sb-verse-image-spinner" size="2rem" />
          )}
        </div>

        <div className="sb-verse-image-controls">
          <div role="status" className="sb-verse-image-status">
            {drawFailed.value ? (
              <p className="sb-verse-image-warning">
                {t("verse-image-draw-failed", {
                  defaultValue: "This browser couldn't make the image.",
                })}
              </p>
            ) : tooLong.value ? (
              <p className="sb-verse-image-warning">
                {shape.value === "tall"
                  ? t("verse-image-too-long", {
                      defaultValue:
                        "This passage is too long for one image. Select fewer verses.",
                    })
                  : t("verse-image-too-long-for-shape", {
                      defaultValue:
                        "This passage is too long for this shape. Try a taller one, or select fewer verses.",
                    })}
              </p>
            ) : null}
            {photoError.value && (
              <p className="sb-verse-image-warning">{photoError.value}</p>
            )}
          </div>

          <Section
            title={t("verse-image-photos", {
              defaultValue: "Background photo",
            })}
          >
            <div className="sb-verse-image-photos">
              <button
                {...swatchProps(
                  "upload",
                  t("verse-image-upload", {
                    defaultValue: "Use your own photo",
                  })
                )}
                className="sb-verse-image-photo sb-verse-image-upload"
                onClick={() => uploadRef.current?.click()}
              >
                <MaterialIcon aria-hidden="true">
                  add_photo_alternate
                </MaterialIcon>
              </button>
              <input
                ref={uploadRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleUpload}
              />
              {GALLERY_PHOTOS.map((photo) => (
                <button
                  key={photo.id}
                  {...swatchProps(
                    photoChoice(photo),
                    translateTitle(t, photo.title)
                  )}
                  className="sb-verse-image-photo"
                  onClick={() => void pickPhoto(photo)}
                >
                  <img
                    // The asset host is another origin. Without this, Chrome
                    // counts each one as megabytes of offline storage.
                    crossOrigin="anonymous"
                    src={photo.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    width={180}
                    height={240}
                  />
                </button>
              ))}
            </div>
          </Section>

          {uploadToSave && (
            <div ref={saveRowRef} className="sb-verse-image-save-photo">
              <Button
                icon="lock"
                size="sm"
                loading={savingPhoto.value}
                onClick={() => void savePhoto()}
              >
                {t("verse-image-save-photo", {
                  defaultValue: "Save to your images",
                })}
              </Button>
              <p className="sb-verse-image-hint">
                {t("verse-image-save-photo-hint", {
                  defaultValue:
                    "Keeps this photo in your account to use again. Only you can see it.",
                })}
              </p>
            </div>
          )}

          {savedPhotos.length > 0 && (
            <Section
              title={t("verse-image-your-images", {
                defaultValue: "Your images",
              })}
            >
              <div ref={savedRowRef} className="sb-verse-image-photos">
                {savedPhotos.map((photo) => (
                  <div key={photo.id} className="sb-verse-image-saved">
                    <button
                      data-photo-id={photo.id}
                      {...swatchProps(
                        savedChoice(photo),
                        t("verse-image-your-photo", {
                          defaultValue: "Your image from {{date}}",
                          date: new Date(photo.createdAtMs).toLocaleString(
                            language,
                            { dateStyle: "medium", timeStyle: "short" }
                          ),
                        })
                      )}
                      className="sb-verse-image-photo"
                      onClick={() => pickSavedPhoto(photo)}
                    >
                      <UserPhoto photo={photo} readPhoto={readPhoto} />
                    </button>
                    {onDeletePhoto && (
                      <DeletePhotoButton
                        photo={photo}
                        onDelete={onDeletePhoto}
                      />
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {library?.privatePhotosStatus?.value === "failed" &&
            library.privatePhotos?.value.length === 0 && (
              <PrivatePhotosFailed
                onRetry={() => void library.syncPrivatePhotos?.()}
              />
            )}

          <Section
            title={t("verse-image-colors", {
              defaultValue: "Background color",
            })}
          >
            <div className="sb-verse-image-colors">
              {COLOR_BACKGROUNDS.map((color) => (
                <button
                  key={color.id}
                  {...swatchProps(
                    colorChoice(color),
                    translateTitle(t, color.title)
                  )}
                  className="sb-verse-image-color"
                  style={{
                    background: `linear-gradient(${color.colors.join(", ")})`,
                  }}
                  onClick={() =>
                    pickColor(colorChoice(color), color.colors, color.tone)
                  }
                />
              ))}
              <ColorPicker
                className={
                  picked === "custom"
                    ? "sb-verse-image-custom-picked"
                    : undefined
                }
                value={customColor.value}
                isMobile={app.isMobile.value}
                ariaLabel={t("verse-image-color-custom", {
                  defaultValue: "Choose another color",
                })}
                onChange={(hex) => {
                  customColor.value = hex;
                  pickColor("custom", [hex, hex], toneForColor(hex));
                }}
              />
            </div>
          </Section>

          <Section title={t("verse-image-shape", { defaultValue: "Shape" })}>
            <FilterPills<VerseImageShape>
              aria-label={t("verse-image-shape", { defaultValue: "Shape" })}
              value={shape.value}
              onChange={(value) => {
                shape.value = value;
              }}
              options={[
                {
                  value: "square",
                  label: t("verse-image-shape-square", {
                    defaultValue: "Square",
                  }),
                },
                {
                  value: "portrait",
                  label: t("verse-image-shape-portrait", {
                    defaultValue: "Portrait",
                  }),
                },
                {
                  value: "tall",
                  label: t("verse-image-shape-tall", {
                    defaultValue: "Story",
                  }),
                },
              ]}
            />
          </Section>

          <Section title={t("verse-image-font", { defaultValue: "Font" })}>
            <FilterPills
              aria-label={t("verse-image-font", { defaultValue: "Font" })}
              value={fontId.value}
              onChange={(value) => {
                fontId.value = value;
              }}
              options={VERSE_IMAGE_FONTS.map((item) => ({
                value: item.id,
                label: (
                  <span style={{ fontFamily: item.family }}>{item.name}</span>
                ),
              }))}
            />
          </Section>

          <Section
            title={t("verse-image-text-size", { defaultValue: "Text size" })}
          >
            <FilterPills<VerseImageTextSize>
              aria-label={t("verse-image-text-size", {
                defaultValue: "Text size",
              })}
              value={textSize.value}
              onChange={(value) => {
                textSize.value = value;
              }}
              options={[
                {
                  value: "small",
                  label: t("verse-image-text-small", { defaultValue: "Small" }),
                },
                {
                  value: "medium",
                  label: t("verse-image-text-medium", {
                    defaultValue: "Medium",
                  }),
                },
                {
                  value: "large",
                  label: t("verse-image-text-large", { defaultValue: "Large" }),
                },
              ]}
            />
          </Section>

          <Section
            title={t("verse-image-align", { defaultValue: "Text alignment" })}
          >
            <FilterPills<VerseImageAlign>
              aria-label={t("verse-image-align", {
                defaultValue: "Text alignment",
              })}
              value={align.value}
              onChange={(value) => {
                align.value = value;
              }}
              options={[
                {
                  value: "left",
                  label: t("verse-image-align-left", { defaultValue: "Left" }),
                },
                {
                  value: "center",
                  label: t("verse-image-align-center", {
                    defaultValue: "Center",
                  }),
                },
                {
                  value: "right",
                  label: t("verse-image-align-right", {
                    defaultValue: "Right",
                  }),
                },
              ]}
            />
          </Section>

          <Section
            title={t("verse-image-tone", { defaultValue: "Text color" })}
          >
            <FilterPills<VerseImageTone>
              aria-label={t("verse-image-tone", { defaultValue: "Text color" })}
              value={tone.value}
              onChange={(value) => {
                design.tonePicked = true;
                tone.value = value;
              }}
              options={[
                {
                  value: "light",
                  label: t("verse-image-tone-light", { defaultValue: "Light" }),
                },
                {
                  value: "dark",
                  label: t("verse-image-tone-dark", { defaultValue: "Dark" }),
                },
              ]}
            />
          </Section>

          <SettingRow
            label={t("verse-image-show-site", {
              defaultValue: "Show {{site}}",
              site: siteName,
            })}
          >
            <Switch
              checked={showSite.value}
              onToggled={(checked) => {
                showSite.value = checked;
              }}
            />
          </SettingRow>
        </div>
      </div>

      <footer className="sb-verse-image-footer">
        {canCopy && (
          <Button
            icon="content_copy"
            size={buttonSize}
            disabled={unavailable}
            loading={working.value === "copy"}
            onClick={() => void handleCopy()}
          >
            {t("verse-image-copy", { defaultValue: "Copy image" })}
          </Button>
        )}
        <Button
          icon="download"
          size={buttonSize}
          variant={canShare ? "secondary" : "primary"}
          disabled={unavailable}
          loading={working.value === "save"}
          onClick={() => void handleSave()}
        >
          {t("verse-image-download", { defaultValue: "Download" })}
        </Button>
        {canShare && (
          <Button
            icon="ios_share"
            size={buttonSize}
            variant="primary"
            disabled={unavailable}
            loading={working.value === "share"}
            onClick={() => void handleShare()}
          >
            {t("share", { defaultValue: "Share" })}
          </Button>
        )}
      </footer>
    </div>
  );
}

/** Opens the editor in a window of its own (a bottom sheet on phones). */
export function openVerseImageEditor(options: {
  modals: ModalManager;
  app: AppState;
  passage: VerseImagePassage;
  library?: PhotoLibrary;
  onDeletePhoto?: (photo: SavedPhoto) => void;
}) {
  const { modals, app, passage, library, onDeletePhoto } = options;
  const design = createVerseImageDesign();
  modals.openModal({
    id: "verse-image-editor",
    title: { key: "share-as-image", defaultValue: "Share as image" },
    mobileSheet: true,
    content: () => (
      <VerseImageEditor
        passage={passage}
        design={design}
        app={app}
        library={library}
        onDeletePhoto={onDeletePhoto}
      />
    ),
  });
}
