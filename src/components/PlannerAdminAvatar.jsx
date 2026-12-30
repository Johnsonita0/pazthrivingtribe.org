function validImageSources(profiles) {
  const candidates = profiles.flatMap((profile) => (
    profile && typeof profile === "object"
      ? [...(Array.isArray(profile.avatarUrls) ? profile.avatarUrls : []), profile.avatarUrl]
      : []
  ));
  return [...new Set(candidates.filter((candidate) => {
    if (typeof candidate !== "string") return false;
    try {
      return new URL(candidate).protocol === "https:";
    } catch {
      return false;
    }
  }))];
}

export default function PlannerAdminAvatar({ profiles, className }) {
  const sources = validImageSources(Array.isArray(profiles) ? profiles : []);
  if (!sources.length) return null;

  return (
    <img
      key={sources.join("|")}
      className={className}
      src={sources[0]}
      alt=""
      referrerPolicy="no-referrer"
      data-avatar-index="0"
      onError={(event) => {
        const nextIndex = Number(event.currentTarget.dataset.avatarIndex || 0) + 1;
        if (nextIndex < sources.length) {
          event.currentTarget.dataset.avatarIndex = String(nextIndex);
          event.currentTarget.src = sources[nextIndex];
        } else {
          event.currentTarget.hidden = true;
        }
      }}
    />
  );
}
