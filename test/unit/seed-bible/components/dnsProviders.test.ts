import {
  guessRegisteredDomain,
  relativeRecordName,
} from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/dnsProviders";

describe("guessRegisteredDomain", () => {
  it("takes the last two parts of the domain", () => {
    expect(guessRegisteredDomain("bible.grace.org")).toBe("grace.org");
    expect(guessRegisteredDomain("a.b.grace.org")).toBe("grace.org");
    expect(guessRegisteredDomain("grace.org")).toBe("grace.org");
  });
});

describe("relativeRecordName", () => {
  it("leaves the registered domain off a record's name", () => {
    expect(
      relativeRecordName("_casualos-verification.bible.grace.org", "grace.org")
    ).toBe("_casualos-verification.bible");
    expect(relativeRecordName("bible.grace.org.", "grace.org")).toBe("bible");
  });

  it("names the registered domain itself @", () => {
    expect(relativeRecordName("grace.org", "grace.org")).toBe("@");
  });

  it("keeps a name that isn't under the domain as it is", () => {
    expect(relativeRecordName("bible.other.org", "grace.org")).toBe(
      "bible.other.org"
    );
    // Not fooled by a domain that merely ends in the same letters.
    expect(relativeRecordName("bible.notgrace.org", "grace.org")).toBe(
      "bible.notgrace.org"
    );
  });
});
