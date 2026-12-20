"use client";

import type { InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "onChange" | "value" | "defaultValue"> & {
  value?: string | number;
  defaultValue?: string | number;
  onValueChange?: (digits: string) => void;
};

function formatted(value: string | number) {
  return String(value).replaceAll(".", "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function AmountInput({ value, defaultValue, onValueChange, ...props }: Props) {
  return <input {...props} type="text" inputMode="numeric" pattern="[0-9]+(\.[0-9]{3})*"
    value={value === undefined ? undefined : formatted(value)}
    defaultValue={defaultValue === undefined ? undefined : formatted(defaultValue)}
    onKeyDown={(event) => {
      props.onKeyDown?.(event);
      if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1 && !/^[0-9]$/.test(event.key)) {
        event.preventDefault();
      }
    }}
    onChange={(event) => {
      const input = event.currentTarget;
      const beforeCaret = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, "").length;
      const digits = input.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 13);
      input.value = formatted(digits);
      let caret = 0;
      for (let count = 0; caret < input.value.length && count < beforeCaret; caret++) {
        if (input.value[caret] !== ".") count++;
      }
      input.setSelectionRange(caret, caret);
      onValueChange?.(digits);
    }} />;
}
