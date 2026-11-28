import type { ReactNode } from "react";

/**
 * A form of fields: a grid of two columns, the names as wide as the widest
 * and the values the rest (WPF: a Grid with an Auto and a * column). Each
 * field takes the form's columns as its own, so the rows line up; in a
 * narrow form the names go above their values (the stylesheet decides).
 */
export function Fields({ children }: { children: ReactNode }) {
  return <div className="form-grid">{children}</div>;
}

/**
 * One field: its name and its value. With `id` the name labels the control
 * of that id; without it the value is read, not chosen. Outside a form the
 * name and the value sit side by side, as the desk shows its choices.
 */
export function Field({
  name,
  id,
  children,
}: {
  name: string;
  id?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="form-field">
      {id === undefined ? (
        <span className="form-name">{name}</span>
      ) : (
        <label className="form-name" htmlFor={id}>
          {name}
        </label>
      )}
      <div className="form-value">{children}</div>
    </div>
  );
}

/** A section of a panel under its name, such as a session's agents. */
export function Section({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="section">
      <p className="sectionname">{name}</p>
      {children}
    </div>
  );
}

/**
 * A section whose name folds it away and back on a click, or Enter or Space
 * (WPF: an Expander), a chevron at its end saying which way. It starts open,
 * and the browser keeps whether it is. `open`, when given, says how it starts,
 * and folds or unfolds it each time it changes; a click in between stands
 * until the next change. `className` names it for its own styles.
 */
export function FoldingSection({
  name,
  className,
  open = true,
  children,
}: {
  name: string;
  className?: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className={className === undefined ? "section" : `section ${className}`} open={open}>
      <summary className="sectionname">{name}</summary>
      {children}
    </details>
  );
}
