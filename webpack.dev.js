const { merge } = require('webpack-merge');
const common = require('./webpack.config.js');
const path = require('path');

module.exports = merge(common, {
  mode: 'development',
  devtool: 'eval-cheap-module-source-map',
  
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    clean: true,
    publicPath: '/'
  },

  watchOptions: {
    ignored: /node_modules/,
    poll: 1000
  },

  stats: {
    ...common.stats,
    logging: 'info',
    loggingDebug: ['webpack']
  }
});