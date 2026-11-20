import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import {
  Table,
  TableRow,
  TableHeader,
  TableCell,
} from "@tiptap/extension-table";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { Callout } from "./callout.js";

// Define extensions compatible with standard Markdown features
// We use the default Tiptap extensions to handle basic content
export const tiptapExtensions = [
  StarterKit.configure({
    // Explicitly enable features that might be disabled in some contexts
    codeBlock: {},
    heading: {},
    // StarterKit 3 already bundles Link: disable it here, it is configured
    // below (avoids the "Duplicate extension names found: ['link']" warning).
    link: false,
  }),
  Image.configure({
    inline: true,
  }),
  Link.configure({
    openOnClick: false,
  }),
  // Tables: without these nodes in the schema, Markdown tables are silently
  // dropped when a page is updated (update_page).
  Table,
  TableRow,
  TableHeader,
  TableCell,
  // Docmost task lists and callouts: without these nodes in the schema they are
  // flattened (checked state lost, ":::info" kept as text) by update_page.
  TaskList,
  TaskItem.configure({ nested: true }),
  Callout,
];
