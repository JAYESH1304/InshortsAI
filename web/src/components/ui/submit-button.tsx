"use client";

import type { ButtonHTMLAttributes } from "react";
import { useFormStatus } from "react-dom";

import { buttonClasses } from "./button-styles";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  pendingText?: string;
  variant?: "primary" | "secondary";
};

export function SubmitButton({
  children,
  pendingText,
  variant = "primary",
  className,
  disabled,
  ...rest
}: Props) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      className={`${buttonClasses.base} ${buttonClasses[variant]} ${className ?? ""}`}
      {...rest}
    >
      {pending ? (pendingText ?? "Please wait…") : children}
    </button>
  );
}
