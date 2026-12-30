import { useEffect, useState } from "react";

const defaultPlannerYear = new Date().getFullYear() + 1;

export default function PlannerMemoryVerseAdmin({ session }) {
  const [year, setYear] = useState(String(defaultPlannerYear));
  const [verses, setVerses] = useState({});
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [lookupSuccess, setLookupSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const token = session?.access_token || session?.accessToken || "";

  useEffect(() => {
    let active = true;
    const loadVerses = async () => {
      setLoading(true);
      setLoadError("");
      if (!token) {
        setLoadError("Your admin session has expired. Sign in again to manage annual verses.");
        setLoading(false);
        return;
      }
      try {
        const response = await fetch("/api/planner-memory-verse", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not load annual memory verses.");
        if (!result.verses || typeof result.verses !== "object" || Array.isArray(result.verses)) {
          throw new Error("Annual memory verse settings were returned in an invalid format.");
        }
        if (active) setVerses(result.verses);
      } catch (error) {
        if (active) setLoadError(error?.message || "Could not load annual memory verses.");
      } finally {
        if (active) setLoading(false);
      }
    };
    loadVerses();
    return () => { active = false; };
  }, [refreshKey, token]);

  const draft = drafts[year] || verses[year] || (year === "2027" ? { reference: "Proverbs 16:3" } : {});
  const updateDraft = (field, value) => {
    setDrafts((current) => ({
      ...current,
      [year]: {
        ...(current[year] || verses[year] || (year === "2027" ? { reference: "Proverbs 16:3" } : {})),
        [field]: value,
      },
    }));
    setSaveError("");
    setSaveSuccess("");
    setLookupError("");
    setLookupSuccess("");
  };

  const lookupPassage = async () => {
    const reference = draft.reference?.trim();
    if (!reference) {
      setLookupError("Enter a Bible reference to look up.");
      return;
    }

    setLookupBusy(true);
    setLookupError("");
    setLookupSuccess("");
    setSaveError("");
    setSaveSuccess("");
    try {
      const response = await fetch(
        `https://bible-api.com/${encodeURIComponent(reference)}?translation=kjv`,
      );
      const passage = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(passage.error || "Could not load this passage. Check the reference and try again.");
      if (!Array.isArray(passage.verses) || passage.verses.length === 0) {
        throw new Error("No verses were found for this passage.");
      }

      const text = typeof passage.text === "string"
        ? passage.text.trim()
        : passage.verses.map((verse) => verse.text).filter(Boolean).join(" ").trim();
      if (!text) throw new Error("The passage was found, but its text could not be loaded.");
      if (text.length > 3000) throw new Error("This passage is too long to save. Look up a shorter passage.");

      const canonicalReference = typeof passage.reference === "string" && passage.reference.trim()
        ? passage.reference.trim()
        : reference;
      setDrafts((current) => ({
        ...current,
        [year]: {
          ...(current[year] || verses[year] || {}),
          reference: canonicalReference,
          text,
        },
      }));
      setLookupSuccess(`Loaded ${canonicalReference} from the King James Version. Review or edit it, then save.`);
    } catch (error) {
      setLookupError(error?.message || "Could not load this passage.");
    } finally {
      setLookupBusy(false);
    }
  };

  const saveVerse = async (event) => {
    event.preventDefault();
    if (busy || lookupBusy || loading || loadError) return;
    const selectedYear = Number(year);
    if (!Number.isInteger(selectedYear) || selectedYear < 1900 || selectedYear > 2100) {
      setSaveError("Choose a year between 1900 and 2100.");
      return;
    }
    const isUpdate = Boolean(verses[selectedYear]);
    setBusy(true);
    setSaveError("");
    setSaveSuccess("");
    try {
      const response = await fetch("/api/planner-memory-verse", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ year: selectedYear, reference: draft.reference, text: draft.text }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save this year's memory verse.");
      if (!result.verse || Number(result.verse.year) !== selectedYear) {
        throw new Error("The saved memory verse response was invalid.");
      }
      setVerses((current) => ({ ...current, [selectedYear]: result.verse }));
      setDrafts((current) => ({
        ...current,
        [selectedYear]: { reference: result.verse.reference, text: result.verse.text },
      }));
      setSaveSuccess(`Memory verse ${isUpdate ? "updated" : "saved"} for ${selectedYear}.`);
    } catch (error) {
      setSaveError(error?.message || "Could not save this year's memory verse.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="planner-admin-memory-verse" aria-labelledby="planner-admin-memory-verse-title">
      <div className="planner-admin-memory-verse-heading">
        <div>
          <span>ANNUAL PLANNER CONTENT</span>
          <h3 id="planner-admin-memory-verse-title">Memory verse by year</h3>
          <p>Look up any passage in the King James Version, edit it if needed, then save or update that year’s verse.</p>
        </div>
        {loadError && (
          <button type="button" onClick={() => setRefreshKey((current) => current + 1)} disabled={loading}>
            {loading ? "Loading…" : "Retry"}
          </button>
        )}
      </div>
      {loadError && <p className="planner-admin-error" role="alert">{loadError}</p>}
      <form className="planner-admin-memory-verse-form" onSubmit={saveVerse}>
        <label>
          <span>Year</span>
          <input
            type="number"
            min="1900"
            max="2100"
            step="1"
            value={year}
            onChange={(event) => {
              setYear(event.target.value);
              setSaveError("");
              setSaveSuccess("");
              setLookupError("");
              setLookupSuccess("");
            }}
            required
            disabled={loading || Boolean(loadError) || busy || lookupBusy}
          />
        </label>
        <label className="planner-admin-memory-verse-reference-field">
          <span>Bible reference</span>
          <div className="planner-admin-memory-verse-reference-control">
            <input
              type="text"
              value={draft.reference || ""}
              onChange={(event) => updateDraft("reference", event.target.value)}
              maxLength={160}
              placeholder="Example: Proverbs 16:3"
              required
              disabled={loading || Boolean(loadError) || busy || lookupBusy}
            />
            <button
              className="planner-admin-memory-verse-lookup-button"
              type="button"
              onClick={lookupPassage}
              disabled={loading || Boolean(loadError) || busy || lookupBusy || !draft.reference?.trim()}
            >
              {lookupBusy ? "Looking up…" : "Find passage"}
            </button>
          </div>
        </label>
        <label className="planner-admin-memory-verse-text-field">
          <span>Verse text</span>
          <textarea
            value={draft.text || ""}
            onChange={(event) => updateDraft("text", event.target.value)}
            maxLength={3000}
            rows={4}
            placeholder="Enter the verse planners should reflect on this year."
            required
            disabled={loading || Boolean(loadError) || busy || lookupBusy}
          />
        </label>
        {lookupError && <p className="planner-admin-error" role="alert">{lookupError}</p>}
        {lookupSuccess && <p className="planner-admin-success" role="status">{lookupSuccess}</p>}
        {saveError && <p className="planner-admin-error" role="alert">{saveError}</p>}
        {saveSuccess && <p className="planner-admin-success" role="status">{saveSuccess}</p>}
        <button type="submit" disabled={loading || Boolean(loadError) || busy || lookupBusy || !draft.reference?.trim() || !draft.text?.trim()}>
          {busy ? "Saving…" : `${verses[year] ? "Update" : "Save"} ${year || "year"} memory verse`}
        </button>
      </form>
    </section>
  );
}
