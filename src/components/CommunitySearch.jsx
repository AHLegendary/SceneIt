import { useId } from 'react'
import Icon from './Icon.jsx'

// A pill search box with a cyan outline, the search icon and a clear button.
export function SearchField({ value, onChange, onClear, placeholder, label, className = '' }) {
  const id = useId()
  return (
    <div className={`cm-search ${className}`.trim()}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <Icon name="find" size={22} className="cm-search__icon" />
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        maxLength={100}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && value && onClear()}
      />
      {value && (
        <button type="button" className="cm-search__clear" onClick={onClear} aria-label="Clear search">
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  )
}
