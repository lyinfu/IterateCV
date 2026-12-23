type: cv
sections:
  - title: ""
    blocks:
      - use: "[[PRFEN1]]"
        meta:
            LinkedIn: '<a href="https://example.com">Overriden to foo.bar</a>'
  - title: "PERSONAL STATEMENT"
    blocks:
      - raw: "This is me"
  - title: "KEY SKILLS"
    blocks:
      - type: "SKLEN"
        content:
          - "A new type of skill"
    options:
      appendNewline: false
  - title: "EXPERIENCE"
    blocks:
      - use: "[[EMPEN1 Speedwagon 1]]"
        content:
          - "This is overridden"
      - use: "[[EMPEN2 Stardust 1]]"
      - type: "EMPEN"
        meta:
            FormalName: "Another company"
            Position: "Leader"
            StartDate: 2026-01-01
            EndDate:
        content:
            - "A good context"
            - "A good action"
            - "A good result"
  - title: "ACTIVITIES & ACHIEVEMENTS"
    blocks:
      - use: "[[AWDEN1]]"
      - use: "[[AWDEN2]]"
    options:
      appendNewline: false
  - title: "SKILLS & PROFICIENCY"
    blocks:
      - use: "[[SKLEN1]]"
      - use: "[[SKLEN2]]"
      - use: "[[SKLEN3]]"
    options:
      appendNewline: false
