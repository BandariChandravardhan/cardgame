import { STATS } from '../state/constants.js';

// A card is pure HTML/CSS - no artwork, no images, no SVG from a franchise.
// The colour comes from --theme-color, set once on the app root.
export default function Card({ card, arenaStat, selected = false, disabled = false, onClick, compact = false }) {
  const interactive = Boolean(onClick) && !disabled;
  const Tag = interactive ? 'button' : 'div';

  return (
    <Tag
      className={`card${selected ? ' card--selected' : ''}${compact ? ' card--compact' : ''}${disabled ? ' card--disabled' : ''}`}
      {...(interactive ? { type: 'button', onClick, 'aria-pressed': selected } : {})}
    >
      <span className="card__name">{card.name}</span>

      <span className="card__stats">
        {STATS.map(({ key, label }) => (
          <span key={key} className={`stat${arenaStat === key ? ' stat--arena' : ''}`}>
            <span className="stat__label">{label}</span>
            <span className="stat__value">{card[key]}</span>
          </span>
        ))}
      </span>

      {!compact && card.description ? <span className="card__desc">{card.description}</span> : null}
    </Tag>
  );
}
