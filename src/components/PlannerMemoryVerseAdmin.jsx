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
  const [busy, setBusy] = useState(false);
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

  const draft = drafts[year] || verses[year] || {};
  const updateDraft = (field, value) => {
    setDrafts((current) => ({
      ...current,
      [year]: { ...(current[year] || verses[year] || {}), [field]: value },
    }));
    setSaveError("");
    setSaveSuccess("");
  };

  const saveVerse = async (event) => {
    event.preventDefault();
    if (busy || loading || loadError) return;
    const selectedYear = Number(year);
    if (!Number.isInteger(selectedYear) || selectedYear < 1900 || selectedYear > 2100) {
      setSaveError("Choose a year between 1900 and 2100.");
      return;
    }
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
      setSaveSuccess(`Memory verse saved for ${selectedYear}.`);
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
          <p>Choose a year and set the verse planners will see on their annual plan card.</p>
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
            }}
            required
            disabled={loading || Boolean(loadError) || busy}
          />
        </label>
        <label>
          <span>Bible reference</span>
          <input
            type="text"
            value={draft.reference || ""}
            onChange={(event) => updateDraft("reference", event.target.value)}
            maxLength={160}
            placeholder="Example: Psalm 23:1"
            required
            disabled={loading || Boolean(loadError) || busy}
          />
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
            disabled={loading || Boolean(loadError) || busy}
          />
        </label>
        {saveError && <p className="planner-admin-error" role="alert">{saveError}</p>}
        {saveSuccess && <p className="planner-admin-success" role="status">{saveSuccess}</p>}
        <button type="submit" disabled={loading || Boolean(loadError) || busy || !draft.reference?.trim() || !draft.text?.trim()}>
          {busy ? "Saving…" : `Save ${year || "year"} memory verse`}
        </button>
      </form>
    </section>
  );
}
