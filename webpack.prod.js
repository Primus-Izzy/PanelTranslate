const { merge } = require('webpack-merge');
const common = require('./webpack.config.js');
const path = require('path');

module.exports = merge(common, {
  mode: 'production',
  devtool: false,
  
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].[contenthash:8].js',
    chunkFilename: '[name].[contenthash:8].chunk.js',
    clean: true,
    publicPath: '/'
  },

  optimization: {
    ...common.optimization,
    moduleIds: 'deterministic',
    runtimeChunk: 'single',
    splitChunks: {
      ...common.optimization.splitChunks,
      cacheGroups: {
        ...common.optimization.splitChunks.cacheGroups,
        runtime: {
          test: /[\\/]node_modules[\\/]webpack[\\/]/,
          name: 'runtime',
          chunks: 'all'
        }
      }
    }
  }
});