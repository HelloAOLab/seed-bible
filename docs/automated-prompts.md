# Automated pop-ups

An automated pop-up is one Seed Bible shows without being asked to: "Would you like a quick tour?", "Install the app", "Try the Christmas theme?". They all go through one place, [`PromptsManager`](../packages/seed-bible/seed-bible/managers/PromptsManager.ts), which keeps two promises:

1. **There is never more than one on screen.**
2. **One trigger never leads to more than one.** Closing a pop-up isn't a trigger, so answering one never brings up the next. (Finishing the introduction tour can lead to one setup offer; see below.)

## The two kinds

**Suggestions** are the app's own idea. At most **one a day** on each device (counted by the local date), and only once the reader has been in view with nothing over it for `SUGGESTION_DELAY_MS`. If several apply, the one with the lowest `order` shows, and the others wait for another day.

The one exception is **setting up after the tour**. When someone takes the introduction tour to its end for the first time, one more suggestion may follow, if its rule says `setup: true` (installing the app, or else saving a translation). Declining, skipping or replaying the tour brings up nothing.

A visit (one page load) gives up its suggestion when something else has already interrupted: another automated pop-up, a tour, an extension asking for permission, or a friend or claim link's dialog. No suggestion is made in a compact partner-site embed, or on a visit that started from a shared link.

**Follow-ups** respond to something the user just did, such as signing in. At most **one per action**. If a suggestion card is up, the follow-up takes its place, and the suggestion comes back another day. If a dialog is up, a follow-up with `waits: true` holds on until it closes; one without is dropped.

Corner cards are hidden while a dialog or a tour is up.

## The rules table

`PROMPT_RULES` in `PromptsManager.ts` is the one list of pop-ups. Change an `order` there to change which comes first.

| Id                     | Kind       | Order | Waits for dialogs | Shown when                                                                                                                | Looks like  | Not asked again                                                       |
| ---------------------- | ---------- | ----- | ----------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------- |
| `tutorial-offer`       | suggestion | 10    |                   | The user has never taken or declined the tour                                                                             | Corner card | Once answered (kept on the device and the account)                    |
| `install-app`          | suggestion | 20    |                   | Not installed yet                                                                                                         | Dialog      | Once closed (kept on the device and the account)                      |
| `offline-update`       | suggestion | 30    |                   | A saved translation has a newer version, and the device is set to save data                                               | Dialog      | For that version, until the app is reopened                           |
| `offline-download`     | suggestion | 40    |                   | Nothing is saved yet, or this translation has been in use for a day                                                       | Dialog      | For that translation                                                  |
| `christmas-theme`      | suggestion | 50    |                   | December 1 to January 6, on one of our own light or dark themes                                                           | Corner card | Until next season (kept on the device)                                |
| `ext_*`                | suggestion | last  |                   | Up to the extension. References uses it to offer to save reference data                                                   | Up to it    | Up to it. References asks once per device                             |
| `adopt-device-content` | follow-up  | 10    | yes               | Signing in with notes, highlights or bookmarks made while signed out                                                      | Dialog      | Once answered. Closed or skipped, it asks the next time the app opens |
| `display-name`         | follow-up  | 20    | yes               | Signing in to an account with no name                                                                                     | Dialog      | Once answered                                                         |
| `ui-language-switch`   | follow-up  | 30    | no                | Picking a translation in a language other than the app's                                                                  | Dialog      | Until the browser tab is closed, or for good with "Never ask again"   |
| `offline-recovery`     | follow-up  | 40    | no                | A chapter that failed to load comes back on a retry                                                                       | Corner card | For that translation, until the app is reopened                       |
| `tutorial-tip`         | follow-up  | 50    | no                | Using a feature with a tour for the first time (see [Tutorials](../packages/seed-bible/seed-bible/managers/TUTORIALS.md)) | Tour        | Once shown, or for good with "turn off tutorials"                     |

## What isn't covered

- **Dialogs the user asked for**, by pressing something or opening a link: confirmations, sign-in, a friend link. They can show at any time, and automated pop-ups keep off them.
- **Permission questions from extensions.** They have a queue of their own, so they show one at a time, but several updates that need new permissions still ask one after the other.
- **"Turn off tutorials?"**, which follows skipping a tour. It is the one pop-up that closing another still leads to.
- **Toasts**, which need no answer and queue one at a time, and the cards for friends' shared sessions.
- **PostHog surveys**, which are set up in PostHog and drawn by its own script. Anyone adding one should keep it to a page where no suggestion shows.

## Adding one

1. Add an id to `PROMPT_RULES`, as a `suggestion` or a `follow-up`, and pick its `order`. Give a suggestion `setup: true` only if it helps a new user get set up, so that it can follow the tour.
2. In the manager that owns it, write an `open()` that shows it and returns `true`, or returns `false` when there's nothing to ask. **Record "already asked" inside `open()`**, so a pop-up that never got its turn isn't counted as seen.
3. Hand it over, usually in `SeedBibleStateManager`:

```ts
prompts.suggest({
  id: "install-app",
  open: () => {
    if (!onboarding.installAvailable.peek()) return false;
    onboarding.openInstall();
    return true;
  },
  isOpen: () => onboarding.step.value !== "done",
  // For a corner card, `close` takes it down unanswered to make room.
});

prompts.followUp({
  id: "display-name",
  // Name the action when more than one follow-up can come from it.
  trigger: signInTrigger(),
  open,
  isOpen,
});
```

4. Prefer a corner card, drawn with `PromptCard`, over a dialog: a card doesn't stop anyone from reading. Render it in `app/main.tsx` with the others, inside the `screenBusy` check. If it has to be a dialog and doesn't open through `state.modals`, add it to `screenBusy` in `SeedBibleStateManager`.

An extension makes a suggestion with `state.prompts.suggest`, using an id that starts with `ext_`, and yields the function it returns so that uninstalling withdraws it.
