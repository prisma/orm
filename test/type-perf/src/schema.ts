const MODELS_PER_GROUP = 10;

function group(g: number): string {
  const prev = g - 1;
  const previousOrg =
    g === 0
      ? ''
      : `
  previousId   Uuid?
  previous     Organization${prev}? @relation(fields: [previousId], references: [id])`;
  const nextOrg = `
  next         Organization${g + 1}[]`;
  return `model Organization${g} {
  id           Uuid     @id @onCreate(uuid())
  name         String
  slug         String   @unique
  settings     Json?
  createdAt    DateTime @default(now())${previousOrg}
  users        User${g}[]
  projects     Project${g}[]
  invoices     Invoice${g}[]${nextOrg}
}

model User${g} {
  id          Uuid      @id @onCreate(uuid())
  email       String    @unique
  name        String?
  role        Role
  isActive    Boolean   @default(true)
  lastLoginAt DateTime?
  createdAt   DateTime  @default(now())
  orgId       Uuid
  managerId   Uuid?
  org         Organization${g} @relation(fields: [orgId], references: [id])
  manager     User${g}?        @relation("Reports", fields: [managerId], references: [id])
  reports     User${g}[]       @relation("Reports")
  projects    Project${g}[]
  tasks       Task${g}[]
  comments    Comment${g}[]
  attachments Attachment${g}[]
}

model Project${g} {
  id          Uuid     @id @onCreate(uuid())
  name        String
  description String?
  status      Status   @default(Open)
  budget      Decimal?
  createdAt   DateTime @default(now())
  orgId       Uuid
  ownerId     Uuid
  org         Organization${g} @relation(fields: [orgId], references: [id])
  owner       User${g}         @relation(fields: [ownerId], references: [id])
  tasks       Task${g}[]
  invoiceLines InvoiceLine${g}[]

  @@unique([orgId, name])
}

model Task${g} {
  id          Uuid      @id @onCreate(uuid())
  title       String
  description String?
  status      Status    @default(Open)
  priority    Int       @default(0)
  estimate    Float?
  dueAt       DateTime?
  createdAt   DateTime  @default(now())
  projectId   Uuid
  assigneeId  Uuid?
  project     Project${g} @relation(fields: [projectId], references: [id])
  assignee    User${g}?   @relation(fields: [assigneeId], references: [id])
  comments    Comment${g}[]
  tags        TaskTag${g}[]
  attachments Attachment${g}[]

  @@index([projectId, status])
}

model Comment${g} {
  id        Uuid      @id @onCreate(uuid())
  body      String
  createdAt DateTime  @default(now())
  editedAt  DateTime?
  taskId    Uuid
  authorId  Uuid
  task      Task${g} @relation(fields: [taskId], references: [id])
  author    User${g} @relation(fields: [authorId], references: [id])
}

model Tag${g} {
  id    Uuid    @id @onCreate(uuid())
  label String  @unique
  color String?
  tasks TaskTag${g}[]
}

model TaskTag${g} {
  taskId Uuid
  tagId  Uuid
  task   Task${g} @relation(fields: [taskId], references: [id])
  tag    Tag${g}  @relation(fields: [tagId], references: [id])

  @@id([taskId, tagId])
}

model Attachment${g} {
  id           Uuid     @id @onCreate(uuid())
  fileName     String
  mimeType     String
  sizeBytes    BigInt
  metadata     Json?
  createdAt    DateTime @default(now())
  taskId       Uuid
  uploadedById Uuid
  task         Task${g} @relation(fields: [taskId], references: [id])
  uploadedBy   User${g} @relation(fields: [uploadedById], references: [id])
}

model Invoice${g} {
  id       Uuid      @id @onCreate(uuid())
  number   String    @unique
  currency String
  total    Decimal
  issuedAt DateTime
  paidAt   DateTime?
  orgId    Uuid
  org      Organization${g} @relation(fields: [orgId], references: [id])
  lines    InvoiceLine${g}[]
}

model InvoiceLine${g} {
  id          Uuid     @id @onCreate(uuid())
  description String
  quantity    Int
  unitPrice   Decimal
  invoiceId   Uuid
  projectId   Uuid?
  invoice     Invoice${g}  @relation(fields: [invoiceId], references: [id])
  project     Project${g}? @relation(fields: [projectId], references: [id])
}
`;
}

/** A row with eight required keys, each held by one relation, for the case that creates one from callbacks. */
const EIGHT_KEYS = `model Handover {
  id           Uuid   @id @onCreate(uuid())
  note         String
  orgId        Uuid
  fromUserId   Uuid
  toUserId     Uuid
  approverId   Uuid
  projectId    Uuid
  taskId       Uuid
  commentId    Uuid
  attachmentId Uuid
  org          Organization0 @relation(fields: [orgId], references: [id])
  fromUser     User0         @relation("HandoverFrom", fields: [fromUserId], references: [id])
  toUser       User0         @relation("HandoverTo", fields: [toUserId], references: [id])
  approver     User0         @relation("HandoverApprover", fields: [approverId], references: [id])
  project      Project0      @relation(fields: [projectId], references: [id])
  task         Task0         @relation(fields: [taskId], references: [id])
  comment      Comment0      @relation(fields: [commentId], references: [id])
  attachment   Attachment0   @relation(fields: [attachmentId], references: [id])
}
`;

export function schemaFor(models: number): string {
  if (models % MODELS_PER_GROUP !== 0) {
    throw new Error(`${models} is not a multiple of ${MODELS_PER_GROUP}`);
  }
  const groups = models / MODELS_PER_GROUP;
  const parts = [
    '// use prisma-8',
    '',
    'enum Role {\n  Admin\n  Member\n  Guest\n}',
    '',
    'enum Status {\n  Open\n  InProgress\n  Done\n  Archived\n}',
    '',
  ];
  for (let g = 0; g < groups; g++) {
    const text = group(g);
    parts.push(g === groups - 1 ? text.replace(/\n {2}next +Organization\d+\[\]/, '') : text);
  }
  parts.push(EIGHT_KEYS);
  return parts.join('\n');
}
