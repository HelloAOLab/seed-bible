import "./CustomizationAboutFields.css";
import { useSignal } from "@preact/signals";
import type { RefObject } from "preact";
import { useRef } from "preact/hooks";
import { useI18n } from "../../i18n/I18nManager";
import {
  BRAND_ABOUT_LIMITS,
  parseEmailAddress,
  parseWebsiteUrl,
  type BrandAboutLink,
  type BrandAboutService,
} from "../../managers/CustomizationsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { BrandAboutCard } from "../BrandAbout/BrandAboutCard";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { MaterialIcon } from "../icons";
import { TextField, TextInput } from "../TextField/TextField";
import { useDragReorder } from "../useDragReorder";

/** A link as it's being typed; its address may not be a valid one yet. */
interface LinkRow {
  key: number;
  label: string;
  url: string;
  /** Left at least once, so a missing or bad address may now say so. */
  touched: boolean;
}

let nextRowKey = 0;

function rowsFrom(links: BrandAboutLink[] | undefined): LinkRow[] {
  return (links ?? []).map((link) => ({
    key: nextRowKey++,
    label: link.label,
    url: link.url,
    touched: false,
  }));
}

/** The links to save: every row with a good address, in order. */
function linksFrom(rows: LinkRow[]): BrandAboutLink[] {
  return rows.flatMap((row) => {
    const url = parseWebsiteUrl(row.url);
    return url ? [{ label: row.label.trim(), url }] : [];
  });
}

/** A labeled link with no address, or with one that isn't a web address. */
function linkRowIsUnsaved(row: LinkRow): boolean {
  const url = row.url.trim();
  return url ? parseWebsiteUrl(url) === null : row.label.trim() !== "";
}

/** A service as it's being typed. */
interface ServiceRow extends BrandAboutService {
  key: number;
}

function serviceRowsFrom(
  services: BrandAboutService[] | undefined
): ServiceRow[] {
  return (services ?? []).map((service) => ({
    key: nextRowKey++,
    name: service.name,
    time: service.time,
  }));
}

/** The services to save: every row with something typed in it, in order. */
function servicesFrom(rows: ServiceRow[]): BrandAboutService[] {
  return rows.flatMap((row) =>
    row.name.trim() || row.time.trim()
      ? [{ name: row.name.trim(), time: row.time.trim() }]
      : []
  );
}

/** Moves an item of a list, or returns null when `to` is off its end. */
function moved<T>(items: T[], from: number, to: number): T[] | null {
  if (to < 0 || to >= items.length) return null;
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item === undefined) return null;
  next.splice(to, 0, item);
  return next;
}

/**
 * The grip a row is dragged by, which also moves it with the up and down
 * arrow keys and keeps focus on it in its new place.
 */
function ReorderHandle(props: {
  index: number;
  label: string;
  listRef: RefObject<HTMLUListElement>;
  onMove: (from: number, to: number) => void;
  handleProps: ReturnType<ReturnType<typeof useDragReorder>["getHandleProps"]>;
}) {
  const { index, label, listRef, onMove, handleProps } = props;
  return (
    <button
      type="button"
      className="sb-cz-about-handle"
      aria-label={label}
      {...handleProps}
      onKeyDown={(event: KeyboardEvent) => {
        const to =
          event.key === "ArrowUp"
            ? index - 1
            : event.key === "ArrowDown"
              ? index + 1
              : null;
        if (to === null) return;
        event.preventDefault();
        onMove(index, to);
        requestAnimationFrame(() => {
          const handles = listRef.current?.querySelectorAll<HTMLElement>(
            ".sb-cz-about-handle"
          );
          handles?.[to]?.focus();
        });
      }}
    >
      <MaterialIcon aria-hidden="true">drag_indicator</MaterialIcon>
    </button>
  );
}

/** Focuses the first box of a list's last row, once it's on screen. */
function focusLastRow(listRef: RefObject<HTMLUListElement>) {
  requestAnimationFrame(() => {
    listRef.current
      ?.querySelector<HTMLInputElement>("li:last-child input")
      ?.focus();
  });
}

/**
 * The About card's fields in the Custom Branding editor's General section,
 * with a preview of the card beside them (under them on a narrow screen).
 * Text fields save as they're typed; an address that isn't valid yet isn't
 * saved, and says so once the field is left. What's typed is kept here
 * rather than read back from the draft, which drops blank parts, so a
 * leading space or line break isn't wiped as it's typed.
 */
export function CustomizationAboutFields(props: { state: SeedBibleState }) {
  const { customizations } = props.state;
  const { t } = useI18n();
  const record = customizations.editingCustomization.value;
  const about = record?.about ?? {};
  const rows = useSignal<LinkRow[]>(rowsFrom(about.links));
  const description = useSignal(about.description ?? "");
  const email = useSignal(about.email ?? "");
  const phone = useSignal(about.phone ?? "");
  const address = useSignal(about.address ?? "");
  const officeHours = useSignal(about.officeHours ?? "");
  const serviceRows = useSignal<ServiceRow[]>(serviceRowsFrom(about.services));
  const emailTouched = useSignal(false);
  const listRef = useRef<HTMLUListElement>(null);
  const servicesRef = useRef<HTMLUListElement>(null);

  const setRows = (next: LinkRow[]) => {
    rows.value = next;
    customizations.updateEditingAbout({ links: linksFrom(next) });
  };
  const updateRow = (key: number, changes: Partial<LinkRow>) =>
    setRows(
      rows.value.map((row) => (row.key === key ? { ...row, ...changes } : row))
    );
  const moveRow = (from: number, to: number) => {
    const next = moved(rows.value, from, to);
    if (next) setRows(next);
  };
  const { getRowClassName, getHandleProps } = useDragReorder({
    itemCount: rows.value.length,
    onReorder: moveRow,
  });

  const setServiceRows = (next: ServiceRow[]) => {
    serviceRows.value = next;
    customizations.updateEditingAbout({ services: servicesFrom(next) });
  };
  const updateServiceRow = (key: number, changes: Partial<ServiceRow>) =>
    setServiceRows(
      serviceRows.value.map((row) =>
        row.key === key ? { ...row, ...changes } : row
      )
    );
  const moveServiceRow = (from: number, to: number) => {
    const next = moved(serviceRows.value, from, to);
    if (next) setServiceRows(next);
  };
  const serviceDrag = useDragReorder({
    itemCount: serviceRows.value.length,
    onReorder: moveServiceRow,
  });

  if (!record) {
    return null;
  }

  const addLink = () => {
    rows.value = [
      ...rows.value,
      { key: nextRowKey++, label: "", url: "", touched: false },
    ];
    focusLastRow(listRef);
  };

  const addService = () => {
    serviceRows.value = [
      ...serviceRows.value,
      { key: nextRowKey++, name: "", time: "" },
    ];
    focusLastRow(servicesRef);
  };

  const emailError =
    emailTouched.value &&
    email.value.trim() !== "" &&
    parseEmailAddress(email.value) === null;

  return (
    <section
      className="sb-cz-about-wrap"
      aria-labelledby="sb-customization-about-heading"
    >
      <div className="sb-cz-about">
        <div className="sb-cz-about-fields">
          <div>
            <h3
              id="sb-customization-about-heading"
              className="sb-cz-about-heading"
            >
              {t("brand-about-heading", { defaultValue: "About" })}
            </h3>
            <p className="sb-cz-about-intro">
              {t("brand-about-intro", {
                defaultValue:
                  "Shown when someone taps your logo, and at the top of the About page.",
              })}
            </p>
          </div>

          <TextField
            id="sb-customization-about-description"
            label={t("brand-about-description", {
              defaultValue: "Description",
            })}
            optional
            multiline
            maxLength={BRAND_ABOUT_LIMITS.description}
            showCount
            value={description.value}
            hint={t("brand-about-description-hint", {
              defaultValue: "A sentence or two about who you are.",
            })}
            onValueInput={(value) => {
              description.value = value;
              customizations.updateEditingAbout({ description: value });
            }}
          />

          <div className="sb-field">
            <span className="sb-field-label" id="sb-customization-about-links">
              {t("brand-about-links", { defaultValue: "Links" })}{" "}
              <span className="sb-field-optional">
                {t("brand-about-links-limit", {
                  defaultValue: "(Up to {{count}})",
                  count: BRAND_ABOUT_LIMITS.links,
                })}
              </span>
            </span>
            {rows.value.length > 0 && (
              <ul
                ref={listRef}
                className="sb-cz-about-links"
                aria-labelledby="sb-customization-about-links"
              >
                {rows.value.map((row, index) => {
                  const number = index + 1;
                  const badUrl = row.touched && linkRowIsUnsaved(row);
                  const errorId = `sb-customization-about-link-${row.key}-error`;
                  return (
                    <li
                      key={row.key}
                      className={`sb-cz-about-link${getRowClassName(index)}`}
                    >
                      <div className="sb-cz-about-row">
                        <ReorderHandle
                          index={index}
                          label={t("brand-about-link-move", {
                            defaultValue:
                              "Move link {{number}}. Use the up and down arrow keys.",
                            number,
                          })}
                          listRef={listRef}
                          onMove={moveRow}
                          handleProps={getHandleProps(index)}
                        />
                        <TextInput
                          size="sm"
                          className="sb-cz-about-link-label"
                          aria-label={t("brand-about-link-label", {
                            defaultValue: "Link {{number}} label",
                            number,
                          })}
                          placeholder={t("brand-about-link-label-placeholder", {
                            defaultValue: "Label",
                          })}
                          maxLength={BRAND_ABOUT_LIMITS.linkLabel}
                          value={row.label}
                          onValueInput={(label) =>
                            updateRow(row.key, { label })
                          }
                          onBlur={() => updateRow(row.key, { touched: true })}
                        />
                        <TextInput
                          size="sm"
                          type="url"
                          inputMode="url"
                          className="sb-cz-about-link-url"
                          aria-label={t("brand-about-link-url", {
                            defaultValue: "Link {{number}} web address",
                            number,
                          })}
                          placeholder={t("brand-about-link-url-placeholder", {
                            defaultValue: "Web address",
                          })}
                          invalid={badUrl}
                          aria-describedby={badUrl ? errorId : undefined}
                          value={row.url}
                          onValueInput={(url) => updateRow(row.key, { url })}
                          onBlur={() => {
                            const url = parseWebsiteUrl(row.url);
                            updateRow(row.key, {
                              touched: true,
                              ...(url ? { url } : {}),
                            });
                          }}
                        />
                        <IconButton
                          className="sb-cz-about-link-remove"
                          icon="close"
                          label={t("brand-about-link-remove", {
                            defaultValue: "Remove link {{number}}",
                            number,
                          })}
                          onClick={() =>
                            setRows(rows.value.filter((r) => r.key !== row.key))
                          }
                        />
                      </div>
                      {badUrl && (
                        <p id={errorId} className="sb-field-error" role="alert">
                          {t("brand-about-link-invalid", {
                            defaultValue:
                              "Enter a web address like example.org. This link isn't saved until then.",
                          })}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {rows.value.length < BRAND_ABOUT_LIMITS.links && (
              <Button
                variant="ghost"
                size="sm"
                icon="add"
                className="sb-cz-about-add-link"
                onClick={addLink}
              >
                {t("brand-about-add-link", { defaultValue: "Add link" })}
              </Button>
            )}
          </div>

          <div className="sb-field">
            <span
              className="sb-field-label"
              id="sb-customization-about-services"
            >
              {t("brand-about-services", { defaultValue: "Service times" })}{" "}
              <span className="sb-field-optional">
                {t("brand-about-links-limit", {
                  defaultValue: "(Up to {{count}})",
                  count: BRAND_ABOUT_LIMITS.services,
                })}
              </span>
            </span>
            <p
              className="sb-field-hint"
              id="sb-customization-about-services-hint"
            >
              {t("brand-about-services-hint", {
                defaultValue:
                  "When you gather, like Sunday worship or a midweek Bible study.",
              })}
            </p>
            {serviceRows.value.length > 0 && (
              <ul
                ref={servicesRef}
                className="sb-cz-about-services"
                aria-labelledby="sb-customization-about-services"
                aria-describedby="sb-customization-about-services-hint"
              >
                {serviceRows.value.map((row, index) => {
                  const number = index + 1;
                  return (
                    <li
                      key={row.key}
                      className={`sb-cz-about-service${serviceDrag.getRowClassName(index)}`}
                    >
                      <div className="sb-cz-about-row">
                        <ReorderHandle
                          index={index}
                          label={t("brand-about-service-move", {
                            defaultValue:
                              "Move service {{number}}. Use the up and down arrow keys.",
                            number,
                          })}
                          listRef={servicesRef}
                          onMove={moveServiceRow}
                          handleProps={serviceDrag.getHandleProps(index)}
                        />
                        <TextInput
                          size="sm"
                          className="sb-cz-about-service-name"
                          aria-label={t("brand-about-service-name", {
                            defaultValue: "Service {{number}} name",
                            number,
                          })}
                          placeholder={t(
                            "brand-about-service-name-placeholder",
                            { defaultValue: "Sunday worship" }
                          )}
                          maxLength={BRAND_ABOUT_LIMITS.serviceName}
                          value={row.name}
                          onValueInput={(name) =>
                            updateServiceRow(row.key, { name })
                          }
                        />
                        <TextInput
                          size="sm"
                          className="sb-cz-about-service-time"
                          aria-label={t("brand-about-service-time", {
                            defaultValue: "Service {{number}} day and time",
                            number,
                          })}
                          placeholder={t(
                            "brand-about-service-time-placeholder",
                            { defaultValue: "Sundays, 10:30 AM" }
                          )}
                          maxLength={BRAND_ABOUT_LIMITS.serviceTime}
                          value={row.time}
                          onValueInput={(time) =>
                            updateServiceRow(row.key, { time })
                          }
                        />
                        <IconButton
                          className="sb-cz-about-service-remove"
                          icon="close"
                          label={t("brand-about-service-remove", {
                            defaultValue: "Remove service {{number}}",
                            number,
                          })}
                          onClick={() =>
                            setServiceRows(
                              serviceRows.value.filter((r) => r.key !== row.key)
                            )
                          }
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {serviceRows.value.length < BRAND_ABOUT_LIMITS.services && (
              <Button
                variant="ghost"
                size="sm"
                icon="add"
                className="sb-cz-about-add-service"
                onClick={addService}
              >
                {t("brand-about-add-service", { defaultValue: "Add service" })}
              </Button>
            )}
          </div>

          <TextField
            id="sb-customization-about-office-hours"
            label={t("brand-about-office-hours", {
              defaultValue: "Office hours",
            })}
            optional
            multiline
            rows={2}
            maxLength={BRAND_ABOUT_LIMITS.officeHours}
            value={officeHours.value}
            hint={t("brand-about-office-hours-hint", {
              defaultValue: "For example: Mon–Thu, 9 AM–4 PM",
            })}
            onValueInput={(value) => {
              officeHours.value = value;
              customizations.updateEditingAbout({ officeHours: value });
            }}
          />

          <div className="sb-cz-about-pair">
            <TextField
              id="sb-customization-about-email"
              label={t("brand-about-email", { defaultValue: "Email" })}
              optional
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email.value}
              error={
                emailError
                  ? t("brand-about-email-invalid", {
                      defaultValue:
                        "Enter an email address like hello@example.org. Until then, the last valid address stays.",
                    })
                  : undefined
              }
              onValueInput={(value) => {
                email.value = value;
                if (!value.trim()) {
                  customizations.updateEditingAbout({ email: undefined });
                  return;
                }
                const parsed = parseEmailAddress(value);
                if (parsed) {
                  customizations.updateEditingAbout({ email: parsed });
                }
              }}
              onBlur={() => {
                emailTouched.value = true;
              }}
            />
            <TextField
              id="sb-customization-about-phone"
              label={t("brand-about-phone", { defaultValue: "Phone" })}
              optional
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={BRAND_ABOUT_LIMITS.phone}
              value={phone.value}
              onValueInput={(value) => {
                phone.value = value;
                customizations.updateEditingAbout({ phone: value });
              }}
            />
          </div>

          <TextField
            id="sb-customization-about-address"
            label={t("brand-about-address", { defaultValue: "Address" })}
            optional
            multiline
            rows={2}
            maxLength={BRAND_ABOUT_LIMITS.address}
            autoComplete="street-address"
            value={address.value}
            hint={t("brand-about-address-hint", {
              defaultValue: "Tapping it opens a map.",
            })}
            onValueInput={(value) => {
              address.value = value;
              customizations.updateEditingAbout({ address: value });
            }}
          />
        </div>

        <div className="sb-cz-about-preview">
          <span className="sb-field-label" aria-hidden="true">
            {t("brand-about-preview", { defaultValue: "Preview" })}
          </span>
          {/* The real card, so it can't drift from what readers see; it's
              a picture here, not something to use. */}
          <div className="sb-cz-about-preview-card" inert>
            <BrandAboutCard
              customization={record}
              logoUrl={customizations.activeLogoUrl.value}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
