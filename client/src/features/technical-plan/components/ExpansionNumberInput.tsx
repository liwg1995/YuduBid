import { useToast } from '../../../shared/ui';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';

interface Props {
  label: string;
  min: 0 | 1;
  value: number;
  disabled: boolean;
  describedBy?: string;
  onChange: (value: number) => void;
}

export default function ExpansionNumberInput({ label, min, value, disabled, describedBy, onChange }: Props) {
  const { showToast } = useToast();
  const valid = (n: number) => Number.isSafeInteger(n) && n >= min;
  return <BufferedNumberInput aria-label={label} aria-describedby={describedBy} min={min} step={1}
    value={value} disabled={disabled}
    onChange={event => {
      const next = event.currentTarget.valueAsNumber;
      if (valid(next)) onChange(next);
    }}
    onBlur={event => {
      if (!valid(event.currentTarget.valueAsNumber)) {
        showToast(`${label}请填写${min ? '正整数' : '非负整数'}，已保留上次有效值 ${value}。`, 'error');
      }
    }} />;
}
