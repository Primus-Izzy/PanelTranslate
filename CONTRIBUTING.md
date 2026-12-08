# Contributing to PanelTranslate

Thank you for your interest in contributing to PanelTranslate! This document provides guidelines and information for contributors.

## Table of Contents

1. [Code of Conduct](#code-of-conduct)
2. [Getting Started](#getting-started)
3. [Development Setup](#development-setup)
4. [Contributing Guidelines](#contributing-guidelines)
5. [Pull Request Process](#pull-request-process)
6. [Issue Reporting](#issue-reporting)
7. [Coding Standards](#coding-standards)
8. [Testing](#testing)
9. [Documentation](#documentation)
10. [Community](#community)

## Code of Conduct

### Our Pledge

We pledge to make participation in our project a harassment-free experience for everyone, regardless of age, body size, disability, ethnicity, gender identity and expression, level of experience, nationality, personal appearance, race, religion, or sexual identity and orientation.

### Our Standards

**Positive behavior includes:**
- Using welcoming and inclusive language
- Being respectful of differing viewpoints and experiences
- Gracefully accepting constructive criticism
- Focusing on what is best for the community
- Showing empathy towards other community members

**Unacceptable behavior includes:**
- The use of sexualized language or imagery
- Trolling, insulting/derogatory comments, and personal or political attacks
- Public or private harassment
- Publishing others' private information without explicit permission
- Other conduct which could reasonably be considered inappropriate

### Enforcement

Project maintainers have the right and responsibility to remove, edit, or reject comments, commits, code, wiki edits, issues, and other contributions that are not aligned to this Code of Conduct. Report unacceptable behavior by opening an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues>, or privately to the maintainer through their GitHub profile, <https://github.com/Primus-Izzy>.

## Getting Started

### Prerequisites

- **Node.js** (v18 or higher)
- **npm** or **yarn**
- **Git**
- **Browser** (Chrome, Firefox, or Edge for testing)
- **Code Editor** (VS Code recommended)

### Development Environment

1. **Fork the repository**
   ```bash
   # Fork on GitHub, then clone your fork
   git clone https://github.com/YOUR_USERNAME/paneltranslate.git
   cd paneltranslate
   ```

2. **Set up upstream remote**
   ```bash
   git remote add upstream https://github.com/paneltranslate/paneltranslate.git
   ```

3. **Install dependencies**
   ```bash
   npm install
   ```

4. **Set up environment variables**
   ```bash
   cp .env.example .env
   # Edit .env with your API keys and configuration
   ```

5. **Start development server**
   ```bash
   npm run dev
   ```

## Development Setup

### Project Structure

```
paneltranslate/
├── src/
│   ├── core/           # Core functionality
│   │   ├── ocr/        # OCR engine
│   │   ├── translation/ # Translation engine
│   │   └── overlay/    # Overlay renderer
│   ├── extension/      # Browser extension
│   │   ├── background/ # Background scripts
│   │   ├── content/    # Content scripts
│   │   └── popup/      # Extension popup
│   ├── api/           # Public API server
│   ├── web/           # Web interface
│   └── utils/         # Shared utilities
├── tests/             # Test files
├── docs/              # Documentation
├── scripts/           # Build and deployment scripts
└── manifest.json      # Extension manifest
```

### Environment Configuration

Create a `.env` file with required configuration:

```env
# Translation APIs
GOOGLE_TRANSLATE_API_KEY=your_google_api_key
DEEPL_API_KEY=your_deepl_api_key

# OCR Configuration
TESSERACT_WORKER_PATH=/workers/tesseract-worker.js

# Development
NODE_ENV=development
DEBUG=paneltranslate:*

# Testing
TEST_IMAGE_PATH=./tests/fixtures/images/
```

### Available Scripts

```bash
# Development
npm run dev              # Start development server with hot reload
npm run dev:extension    # Build extension in watch mode
npm run dev:api          # Start API server in development mode

# Building
npm run build            # Build for production
npm run build:extension  # Build extension only
npm run build:api        # Build API server only

# Testing
npm test                 # Run all tests
npm run test:unit        # Run unit tests
npm run test:integration # Run integration tests
npm run test:e2e         # Run end-to-end tests

# Linting and Formatting
npm run lint             # Run ESLint
npm run lint:fix         # Fix linting issues automatically
npm run format           # Format code with Prettier

# Extension Development
npm run package          # Package extension for store submission
npm run load:chrome      # Load extension in Chrome
npm run load:firefox     # Load extension in Firefox
```

## Contributing Guidelines

### Types of Contributions

We welcome various types of contributions:

1. **Bug Fixes** - Fix existing issues and improve stability
2. **New Features** - Add new functionality as outlined in our roadmap
3. **Performance Improvements** - Optimize existing code
4. **Documentation** - Improve or add documentation
5. **Tests** - Add or improve test coverage
6. **Translations** - Add support for new languages
7. **UI/UX Improvements** - Enhance user interface and experience

### Before You Start

1. **Check existing issues** - Look for existing issues related to your contribution
2. **Create an issue** - For new features, create an issue to discuss the approach
3. **Assign yourself** - Comment on the issue to indicate you're working on it
4. **Stay updated** - Keep your fork updated with the latest changes

### Development Workflow

1. **Create a feature branch**
   ```bash
   git checkout -b feature/your-feature-name
   # or
   git checkout -b fix/issue-number-description
   ```

2. **Make your changes**
   - Follow coding standards
   - Add tests for new functionality
   - Update documentation as needed

3. **Test your changes**
   ```bash
   npm test
   npm run lint
   npm run build
   ```

4. **Commit your changes**
   ```bash
   git add .
   git commit -m "type(scope): description
   
   Detailed description of changes.
   
   Fixes #issue-number"
   ```

5. **Push and create PR**
   ```bash
   git push origin feature/your-feature-name
   # Create pull request on GitHub
   ```

## Pull Request Process

### PR Requirements

- [ ] **Descriptive title** - Clearly describe what the PR does
- [ ] **Detailed description** - Explain the changes and their purpose
- [ ] **Issue reference** - Link to related issues
- [ ] **Tests included** - Add tests for new functionality
- [ ] **Documentation updated** - Update relevant documentation
- [ ] **No breaking changes** - Or clearly document breaking changes
- [ ] **Changelog entry** - Add entry to CHANGELOG.md for significant changes

### PR Template

```markdown
## Description
Brief description of changes and their purpose.

## Type of Change
- [ ] Bug fix (non-breaking change that fixes an issue)
- [ ] New feature (non-breaking change that adds functionality)
- [ ] Breaking change (fix or feature that causes existing functionality to not work as expected)
- [ ] Documentation update

## Related Issues
Fixes #(issue number)

## Testing
- [ ] Unit tests pass
- [ ] Integration tests pass
- [ ] Manual testing completed
- [ ] Extension tested in multiple browsers

## Screenshots (if applicable)
Include before/after screenshots for UI changes.

## Checklist
- [ ] My code follows the project's style guidelines
- [ ] I have performed a self-review of my code
- [ ] I have commented my code, particularly in hard-to-understand areas
- [ ] I have made corresponding changes to the documentation
- [ ] My changes generate no new warnings
- [ ] I have added tests that prove my fix is effective or that my feature works
- [ ] New and existing unit tests pass locally with my changes
```

### Review Process

1. **Automated checks** - All CI checks must pass
2. **Code review** - At least one maintainer review required
3. **Testing** - Manual testing for critical features
4. **Documentation** - Ensure documentation is updated
5. **Approval** - Maintainer approval before merge

## Issue Reporting

### Bug Reports

Use the bug report template:

```markdown
**Describe the bug**
A clear and concise description of what the bug is.

**To Reproduce**
Steps to reproduce the behavior:
1. Go to '...'
2. Click on '....'
3. Scroll down to '....'
4. See error

**Expected behavior**
A clear and concise description of what you expected to happen.

**Screenshots**
If applicable, add screenshots to help explain your problem.

**Environment:**
- Browser: [e.g. Chrome 120]
- Extension version: [e.g. 1.2.0]
- OS: [e.g. Windows 11]
- Website: [e.g. manga site URL]

**Additional context**
Add any other context about the problem here.
```

### Feature Requests

Use the feature request template:

```markdown
**Is your feature request related to a problem?**
A clear and concise description of what the problem is.

**Describe the solution you'd like**
A clear and concise description of what you want to happen.

**Describe alternatives you've considered**
A clear and concise description of any alternative solutions or features you've considered.

**Additional context**
Add any other context or screenshots about the feature request here.

**Priority**
- [ ] Low
- [ ] Medium  
- [ ] High
- [ ] Critical
```

## Coding Standards

### TypeScript/JavaScript

```typescript
// Use TypeScript for all new code
interface TextRegion {
  id: string
  text: string
  boundingBox: BoundingBox
  confidence: number
}

// Prefer arrow functions for short functions
const processRegion = (region: TextRegion): Translation => {
  return translateText(region.text)
}

// Use async/await instead of promises
async function translateImage(imageData: ImageData): Promise<Translation[]> {
  const regions = await detectText(imageData)
  return await translateRegions(regions)
}
```

### Code Style

- **Indentation**: 2 spaces
- **Quotes**: Single quotes for strings
- **Semicolons**: Always use semicolons
- **Line length**: 100 characters maximum
- **Naming**: camelCase for variables and functions, PascalCase for classes

### ESLint Configuration

```json
{
  "extends": [
    "@typescript-eslint/recommended",
    "prettier"
  ],
  "rules": {
    "no-console": "warn",
    "prefer-const": "error",
    "@typescript-eslint/no-unused-vars": "error",
    "@typescript-eslint/explicit-function-return-type": "warn"
  }
}
```

### File Organization

```typescript
// 1. External imports
import { Chrome } from 'chrome-types'
import * as Tesseract from 'tesseract.js'

// 2. Internal imports
import { OCREngine } from '../core/ocr'
import { TranslationEngine } from '../core/translation'

// 3. Type definitions
interface ComponentProps {
  // ...
}

// 4. Constants
const DEFAULT_TIMEOUT = 5000

// 5. Main component/function
export class TextProcessor {
  // ...
}
```

## Testing

### Testing Strategy

1. **Unit Tests** - Test individual functions and components
2. **Integration Tests** - Test component interactions
3. **E2E Tests** - Test complete user workflows
4. **Browser Tests** - Test extension in multiple browsers

### Writing Tests

```typescript
// Unit test example
describe('OCREngine', () => {
  let engine: OCREngine

  beforeEach(() => {
    engine = new OCREngine()
  })

  it('should detect text in image', async () => {
    const imageData = loadTestImage('comic-panel.jpg')
    const regions = await engine.detectText(imageData)
    
    expect(regions).toHaveLength(3)
    expect(regions[0].text).toContain('Hello')
    expect(regions[0].confidence).toBeGreaterThan(0.8)
  })

  it('should handle empty images', async () => {
    const emptyImage = createEmptyImageData()
    const regions = await engine.detectText(emptyImage)
    
    expect(regions).toHaveLength(0)
  })
})
```

### Test Utilities

```typescript
// Test helpers
export const TestUtils = {
  loadTestImage: (filename: string): ImageData => {
    // Load test image from fixtures
  },
  
  createMockTranslation: (text: string): Translation => {
    return {
      originalText: text,
      translatedText: `Translated: ${text}`,
      confidence: 0.95,
      provider: 'google'
    }
  },
  
  setupMockExtensionAPI: () => {
    // Mock Chrome extension APIs
  }
}
```

## Documentation

### Documentation Standards

1. **Code Comments** - Document complex logic and public APIs
2. **README Updates** - Keep README current with new features
3. **API Documentation** - Update API docs for any API changes
4. **Architecture Docs** - Update when adding new major components

### Comment Style

```typescript
/**
 * Detects text regions in the provided image using OCR.
 * 
 * @param imageData - Canvas ImageData object containing the image
 * @param options - OCR configuration options
 * @returns Promise resolving to array of detected text regions
 * 
 * @example
 * ```typescript
 * const regions = await detectText(imageData, { 
 *   language: 'jpn+eng',
 *   minConfidence: 0.7 
 * })
 * ```
 */
async function detectText(
  imageData: ImageData, 
  options: OCROptions = {}
): Promise<TextRegion[]> {
  // Implementation...
}
```

## Community

### Communication Channels

- **GitHub Discussions** - General questions and feature discussions
- **Discord Server** - Real-time chat and community support
- **Email** - Direct contact for sensitive issues

### Getting Help

1. **Check Documentation** - Review existing docs and FAQ
2. **Search Issues** - Look for similar issues or questions
3. **Ask in Discord** - Get help from the community
4. **Create Issue** - For bugs or specific questions

### Mentorship

New contributors can request mentorship:
- Tag `@mentorship` in issues or discussions
- Join the #mentorship channel in Discord
- Attend weekly contributor office hours

### Recognition

We recognize contributors in several ways:
- **Contributors page** on our website
- **Release notes** mention significant contributions
- **Swag** for major contributors
- **Conference speaking** opportunities

---

## Resources

### Learning Resources

- [Chrome Extension Development](https://developer.chrome.com/docs/extensions/)
- [TypeScript Handbook](https://www.typescriptlang.org/docs/)
- [OCR with Tesseract](https://tesseract-ocr.github.io/)
- [Translation APIs](https://cloud.google.com/translate/docs)

### Tools and Extensions

- **VS Code Extensions**:
  - TypeScript and JavaScript
  - Prettier - Code formatter
  - ESLint
  - Chrome Debugger

- **Browser Tools**:
  - Chrome DevTools
  - Firefox Developer Tools
  - Extension debugging tools

---

Thank you for contributing to PanelTranslate! Your efforts help make manga and visual content accessible to readers worldwide. 🌍📚

For questions about contributing, open an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues>.