import { z } from "zod";

import { PASSWORD_RULES } from "./messages";

export { PASSWORD_RULES };

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address").max(254, "Email is too long"));

const newPassword = z
  .string()
  .min(8, PASSWORD_RULES)
  .max(72, "Password must be at most 72 characters")
  .regex(/[A-Za-z]/, PASSWORD_RULES)
  .regex(/\d/, PASSWORD_RULES);

export const displayName = z
  .string()
  .trim()
  .min(1, "Enter your name")
  .max(80, "Name must be at most 80 characters");

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password"),
});

export const signupSchema = z.object({
  displayName,
  email,
  password: newPassword,
});

export const emailOnlySchema = z.object({ email });

export const updatePasswordSchema = z
  .object({
    password: newPassword,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const profileSchema = z.object({ displayName });

export const interestsSchema = z.object({
  categoryIds: z.array(z.uuid()).min(1, "Pick at least one interest").max(20),
});
