---
name: Sinwa Dtype
description: A desktop workspace for dictation and meeting transcripts.
colors:
  ink: "#18251e"
  muted: "#4d6055"
  primary: "#195538"
  paper: "#ffffff"
  canvas: "#f4f6ef"
  studio: "#15271e"
  signal: "#c2ed9e"
  recording: "#9d2137"
typography:
  page-title:
    fontFamily: "Sinwa Sans, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "2.12rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "Sinwa Sans, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "16px"
    lineHeight: 1.55
spacing:
  control-gap: "8px"
  section-padding: "24px"
rounded:
  field: "8px"
  surface: "14px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.field}"
  capture:
    backgroundColor: "{colors.studio}"
    rounded: "{rounded.surface}"
---

## Overview

Put recording, editing and review in one working surface. Dictation begins with the recorder, Meetings gives recording and file transcription separate entries, and Settings groups related controls.

## Colors

Use white surfaces and dark text for editing. Use deep green for primary actions, a lime control for the idle recorder and red for recording, stop and error states. Pair each state color with a text label.

## Typography

Use the local Noto Sans subsets shipped as Sinwa Sans for English and Thai. Use the page title to orient the user and one heading for each distinct task. Keep keyboard shortcuts and elapsed times visually separate from labels.

## Layout

Center the workspace within 1100px. At 810px and below, move navigation to its own row. At 570px and below, stack section headings and controls. Keep enough space below page content for the activity dock.

## Components

- Give primary buttons, selects and text inputs a minimum height of 44px. Keep keyboard focus visible on light and dark surfaces.
- Use the shared activity dock for recording controls, elapsed time and processing status across pages. Respect reduced-motion preferences while retaining the task label and controls.
- Keep model selection, refresh and connection feedback together. Give meeting history and transcript review their own controls.
