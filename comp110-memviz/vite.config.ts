import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'codemirror',
              test: /node_modules\/(@codemirror|@lezer|@uiw\/react-codemirror|codemirror)/,
            },
            {
              name: 'xyflow',
              test: /node_modules\/(@xyflow|dagre|graphlib|lodash)/,
            },
            {
              name: 'react',
              test: /node_modules\/(react|react-dom|scheduler)/,
            },
          ],
        },
      },
    },
  },
})
